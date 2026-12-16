import { alpaca } from "./alpaca";
import { one, q } from "./db";
import { assertPaperOnly, env } from "./env";
import { isLastTradingDayOfWeek, sessionMoments } from "./calendar";
import { analyseNews, ensureProtection, reconcile, runBadNewsExits, runEntries, runExits, runOverdueWatchdog, runSellAll, runTrims } from "./engine";
import { learnFromClosedTrades, trackShadows } from "./learning";
import { alertTeam } from "./mail";
import { getSessions, latestPrices, nextSession, todaySession } from "./market";
import { collectAlpacaNews, collectSec8k } from "./news";
import { acquireLock, claimDailyTask, dailyTaskDone, endRun, kvSet, newsStep, releaseLock, startRun, step, unclaimDailyTask } from "./ops";
import { sendReport } from "./report";
import { DEFAULT_RULES, getActiveRules, saveRulesVersion, type Rules } from "./rules";
import { dateIn, ET, IST, zonedToUtc } from "./time";

const TICK_BUDGET_MS = 250_000;

async function snapshot(kind: "tick" | "close" | "start") {
  const a = await alpaca.account();
  const spy = (await latestPrices(["SPY"]).catch(() => ({} as Record<string, number>))).SPY ?? null;
  const pos = await alpaca.positions();
  await q(`INSERT INTO snapshots (equity, cash, spy_price, positions, kind) VALUES ($1,$2,$3,$4,$5)`, [a.equity, a.cash, spy, pos.length, kind]);
}

/**
 * The main job, called every 5 minutes around the session and every 30 minutes otherwise.
 * Every step is independent: one failure is logged and the rest still run. Exits never
 * depend on the AI, on news, or on the report.
 */
export async function runTick(now = new Date()): Promise<string> {
  assertPaperOnly();
  const holder = await acquireLock("tick", 280);
  if (!holder) return "skipped: another tick is running";
  const runId = await startRun("tick");
  const deadline = Date.now() + TICK_BUDGET_MS;
  const log: string[] = [];
  let failed = false;
  try {
    // rules: if they cannot be read, fall back to defaults with buying paused (exits still run)
    let rules: Rules, rulesVersion: number;
    try { ({ rules, version: rulesVersion } = await getActiveRules()); }
    catch (e) { rules = { ...DEFAULT_RULES, buying_paused: true, pause_reason: "rules unreadable" }; rulesVersion = 0; failed = true; log.push(`rules: ${(e as Error).message}`); }

    const sessionsR = await step("calendar", log, () => getSessions(now));
    if (!sessionsR.ok) { failed = true; throw new Error("no market calendar available"); }
    const sessions = sessionsR.value;
    const st = todaySession(sessions, now);
    const m = st ? sessionMoments(st, rules) : null;
    const marketOpen = !!st && now >= st.openUtc && now < st.closeUtc;
    const today = st?.date ?? dateIn(now, ET);

    if (!(await one(`SELECT 1 FROM snapshots WHERE kind='start'`))) await step("start snapshot", log, () => snapshot("start"));

    // 1) news: each source on its own
    const a = await newsStep("news:alpaca", log, () => collectAlpacaNews(now));
    const s = await newsStep("news:sec8k", log, () => collectSec8k(12));
    if (a.ok || s.ok) log.push(`news +${a.ok ? a.value : 0} benzinga, +${s.ok ? s.value : 0} sec`);
    if (!a.ok && !s.ok) await alertTeam("news_down", "Anchorline news feed is down", log.join("\n"));

    // 2) AI reading, only while it can still lead to a buy or an exit today
    let aiHealthy: boolean | null = null;
    if (st && m && now < st.closeUtc && Date.now() < deadline - 90_000) {
      const r = await step("analyse", log, () => analyseNews({ rules, rulesVersion, sessions, now, deadline, log }));
      aiHealthy = r.ok ? r.value : false;
      await kvSet("health:ai", { ok: aiHealthy, at: new Date().toISOString() }).catch(() => {});
      if (aiHealthy === false) await alertTeam("ai_down", "Anchorline's AI news reader is down, so no new buys (sales keep running)", log.join("\n"));
    }

    // 3) trading session work
    if (marketOpen && st && m) {
      const bookR = await step("reconcile", log, () => reconcile({ rules, sessions, now, log }));
      if (bookR.ok) {
        const book = bookR.value;
        await step("protect", log, () => ensureProtection({ rules, book, log }));
        if (rules.sell_all_requested_at && now >= m.exitAt) {
          const r = await step("sell_all", log, () => runSellAll({ log }));
          if (r.ok) await saveRulesVersion({ ...rules, sell_all_requested_at: null, buying_paused: true, pause_reason: rules.pause_reason ?? "after sell-everything, until Karthik says otherwise" },
            "system", "sell-everything executed; buying stays paused until Karthik says otherwise");
        }
        if (now >= m.exitAt && !(await dailyTaskDone(today, "exits_morning"))) {
          const r = await step("exits_morning", log, () => runExits({ rules, sessions, book, slot: "morning", now, log }));
          await claimDailyTask(today, "exits_morning_tried");
          if (r.ok && r.value) await claimDailyTask(today, "exits_morning");   // only when every exit went out; otherwise retried next run
        }
        if (now >= m.sameDayExitAt && !(await dailyTaskDone(today, "exits_late"))) {
          const r = await step("exits_late", log, () => runExits({ rules, sessions, book, slot: "late", now, log }));
          if (r.ok && r.value) await claimDailyTask(today, "exits_late");   // only when every exit went out; otherwise retried next run
        }
        await step("overdue_watchdog", log, () => runOverdueWatchdog({ rules, sessions, book, today, log }));
        await step("bad_news_exits", log, () => runBadNewsExits({ book, now, log }));
        const acct = await step("account", log, () => alpaca.account());
        if (acct.ok) await step("trims", log, () => runTrims({ rules, book, equity: Number(acct.value.equity), now, log }));
        // new buys only after today's time exits are done (frees slots), and only if everything above was certain
        // Buys wait until the morning exits have run at least once (frees slots). A stuck exit is retried every run
        // but does not block buying all day: its stop-loss is still at the broker.
        if (await dailyTaskDone(today, "exits_morning_tried")) {
          const fresh = await step("reconcile2", log, () => reconcile({ rules, sessions, now, log }));
          if (fresh.ok) await step("entries", log, () => runEntries({ rules, rulesVersion, sessions, book: fresh.value, now, aiHealthy: aiHealthy === true, deadline, log }));
        }
      } else failed = true;
      await step("snapshot", log, () => snapshot("tick"));
      await step("learn", log, () => learnFromClosedTrades(log));
    }

    // 4) evening report (IST clock from the rules), on days the market trades that night
    const istDate = dateIn(now, IST);
    const reportAt = zonedToUtc(istDate, rules.report_time_ist, IST);
    const ns = nextSession(sessions, now);
    if (now >= reportAt && ns && ns.openUtc.getTime() - reportAt.getTime() < 14 * 3600_000 && !(await dailyTaskDone(istDate, "report"))) {
      if (await claimDailyTask(istDate, "report")) {
        const r = await step("report", log, () => sendReport({ rules, rulesVersion, kind: "daily", now, aiHealthy, dashboardUrl: process.env.PUBLIC_URL }));
        if (!r.ok) { await unclaimDailyTask(istDate, "report"); await alertTeam("report_failed", "Anchorline evening update could not be sent", log.join("\n")); }
        else log.push(`report sent: ${r.value.subject} -> ${r.value.to.join(", ")}`);
      }
    }

    // 5) after the close: final reconcile, protection check, snapshot, learning, closing report
    if (st && m && now >= m.closeTasksAt && !(await dailyTaskDone(today, "close"))) {
      const book = await step("close:reconcile", log, () => reconcile({ rules, sessions, now, log }));
      if (book.ok) await step("close:protect", log, () => ensureProtection({ rules, book: book.value, log }));
      await step("close:snapshot", log, () => snapshot("close"));
      await step("close:learn", log, () => learnFromClosedTrades(log));
      await step("close:shadows", log, () => trackShadows({ rules, sessions, now, log }));
      if (book.ok) await claimDailyTask(today, "close");
      if (rules.flatten_on_last_day_of_week && isLastTradingDayOfWeek(sessions, today) && !(await dailyTaskDone(today, "closing_report"))) {
        if (await claimDailyTask(today, "closing_report")) {
          const r = await step("closing_report", log, () => sendReport({ rules, rulesVersion, kind: "closing", now, aiHealthy, dashboardUrl: process.env.PUBLIC_URL }));
          if (!r.ok) await unclaimDailyTask(today, "closing_report");
        }
      }
    } else if (!marketOpen) {
      await step("learn", log, () => learnFromClosedTrades(log));
      await step("shadows", log, () => trackShadows({ rules, sessions, now, log }));
    }

    await kvSet("heartbeat:tick", { at: new Date().toISOString(), dryRun: env.dryRun });
    failed = failed || log.some((l) => / FAILED:/.test(l));
    return log.join("\n") || "ok";
  } catch (e) {
    failed = true;
    log.push(`tick aborted: ${(e as Error).message}`);
    return log.join("\n");
  } finally {
    await endRun(runId, !failed, log.join("\n") || "ok", failed ? log.filter((l) => /FAILED|aborted|rules:/.test(l)).join("\n") : undefined).catch(() => {});
    await releaseLock("tick", holder).catch(() => {});
    if (failed) await alertTeam("tick_failed", "Anchorline needs a look — a scheduled run had problems", log.join("\n"));
  }
}

/**
 * Health check (separate schedule): if the tick has not succeeded recently, run it now and
 * tell the team. Also used by the once-a-day Vercel cron as an independent backstop.
 */
export async function runHealth(now = new Date()): Promise<string> {
  const runId = await startRun("health");
  const notes: string[] = [];
  let ok = true;
  try {
    const last = await one<{ started_at: string }>(`SELECT started_at::text FROM runs WHERE job='tick' AND success ORDER BY started_at DESC LIMIT 1`);
    const ageMin = last ? (now.getTime() - new Date(last.started_at).getTime()) / 60000 : Infinity;
    notes.push(`last good tick ${Number.isFinite(ageMin) ? Math.round(ageMin) + " min ago" : "never"}`);
    if (ageMin > 40) {
      ok = false;
      await alertTeam("tick_stale", "Anchorline missed some scheduled runs and is catching up", notes.join("\n"));
      notes.push(await runTick(now));
    }
    const inbox = await one<{ started_at: string }>(`SELECT started_at::text FROM runs WHERE job='inbox' AND success ORDER BY started_at DESC LIMIT 1`);
    if (inbox && now.getTime() - new Date(inbox.started_at).getTime() > 90 * 60000) {
      ok = false;
      await alertTeam("inbox_stale", "Anchorline has not checked its inbox for over 90 minutes", "Check the cron-job.org inbox job.");
      notes.push("inbox stale");
    }
    // stale locks older than 10 minutes are removed (a crashed run can never block forever)
    await q(`DELETE FROM job_locks WHERE expires_at < now() - interval '10 minutes'`);
    return notes.join("\n");
  } catch (e) {
    ok = false;
    notes.push(`health error: ${(e as Error).message}`);
    await alertTeam("health_error", "Anchorline health check ran into a problem", notes.join("\n"));
    return notes.join("\n");
  } finally {
    await endRun(runId, ok, notes.join("\n")).catch(() => {});
  }
}
