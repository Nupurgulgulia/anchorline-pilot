import { timingSafeEqual } from "node:crypto";
import { migrate } from "@/lib/migrate";
import { selfTest } from "@/lib/selftest";
import { redact } from "@/lib/env";
import { q } from "@/lib/db";
import { env } from "@/lib/env";
import { sendMail, alertTeam } from "@/lib/mail";
import { orderProbe, buyPreview } from "@/lib/probe";
import { buildReportData, sendReport, reportSince } from "@/lib/report";
import { reportHtml, reportSubject } from "@/lib/reportFormat";
import { normaliseText, quoteFound } from "@/lib/scoring";
import { alpaca } from "@/lib/alpaca";
import { exitDecisions, liveSellOrders, stopCoverage } from "@/lib/engine";
import { getSessions } from "@/lib/market";
import { sessionMoments, sessionTimes } from "@/lib/calendar";
import { dateIn, ET } from "@/lib/time";
import { newsHref } from "@/lib/links";
import { linkOpens } from "@/lib/market";
import { getActiveRules } from "@/lib/rules";
import { cronCheck, cronSetup } from "@/lib/cronjob";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorised(req: Request): boolean {
  const secret = process.env.JOB_SECRET ?? "";
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  return !!secret && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
}

/** Protected maintenance actions, answered synchronously: migrate | selftest | status | requeue | env | testmail | report | alert | order_probe | preview | cron_check | cron_setup. Never returns secrets. */
export async function POST(req: Request, ctx: { params: Promise<{ action: string }> }) {
  if (!authorised(req)) return Response.json({ ok: false }, { status: 401 });
  const { action } = await ctx.params;
  try {
    if (action === "migrate") return Response.json({ ok: true, result: await migrate() });
    if (action === "selftest") {
      const checks = await selfTest();
      return Response.json({ ok: checks.every((c) => c.ok), checks });
    }
    if (action === "env") {
      // Names only, never values.
      const names = ["ALPACA_KEY_ID", "ALPACA_SECRET_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY", "DATABASE_URL", "GMAIL_ADDRESS", "GMAIL_APP_PASSWORD",
        "JOB_SECRET", "REPORT_TO", "KARTHIK_FROM", "ALERT_TO", "SEC_USER_AGENT", "CRONJOB_API_KEY", "DRY_RUN", "GEMINI_MODEL"];
      return Response.json({ ok: true, present: Object.fromEntries(names.map((n) => [n, !!process.env[n]?.trim()])), dry_run: env.dryRun, ai: env.aiProvider,
        instruction_senders: env.instructionSenders, report_recipients: env.reportRecipients, alert_to: env.alertTo,
        own_address_in_senders: env.instructionSenders.includes(env.gmailAddress.toLowerCase()) });
    }
    if (action === "testmail") {
      // Only to the team alert address (never to Karthik or anyone else).
      const r = await sendMail({ to: env.alertTo || env.gmailAddress, subject: "Anchorline connection test, nothing to do", text: "Test message from the deployed Anchorline pilot. No action needed." });
      return Response.json({ ok: true, sent_to: "ALERT_TO", accepted: (r?.accepted ?? []).length });
    }
    if (action === "exit_preview") {
      // Read-only dry check: what the time-exit rules decide for every held position at a given slot. No orders.
      const sp = new URL(req.url).searchParams;
      const slot = sp.get("slot") === "late" ? "late" : "morning";
      const { rules } = await getActiveRules();
      const sessions = await getSessions(new Date());
      const today = sp.get("day") ?? sessions.find((x) => x.date >= dateIn(new Date(), ET))?.date ?? dateIn(new Date(), ET);
      const st = sessions.find((x) => x.date === today);
      const m = st ? sessionMoments(sessionTimes(st), rules) : null;
      const [positions, openTrades] = await Promise.all([alpaca.positions(), q<Record<string, unknown>>(`SELECT * FROM trades WHERE status='open'`)]);
      const decisions = exitDecisions({ rules, sessions, positions, openTrades: openTrades as never, today, slot });
      return Response.json({ ok: true, session: today, slot, runs_at_utc: m ? (slot === "morning" ? m.exitAt : m.sameDayExitAt).toISOString() : null,
        would_sell: decisions.filter((d) => d.exit), would_keep: decisions.filter((d) => !d.exit) });
    }
    if (action === "quote_misses") {
      // Read-only: stories rejected with "quote not found", the AI's quote, and the article text where the match stops.
      const rows = await q<{ id: number; symbol: string; quote: string; body: string; headline: string; url: string; source_key: string; created_at: string }>(
        `SELECT s.id, s.symbol, s.quote, n.body, n.headline, n.url, n.source_key, s.created_at::text FROM signals s JOIN news_items n ON n.id = s.news_id
          WHERE s.reject_reason ILIKE '%quote not found%' ORDER BY s.id DESC LIMIT ${Math.min(Number(new URL(req.url).searchParams.get("limit") ?? 10), 40)}`);
      const out = rows.map((r) => {
        const qn = normaliseText(r.quote ?? "").replace(/^["']|["']$/g, "").trim();
        const an = normaliseText(r.body ?? "");
        let k = 0;                                                       // longest prefix of the quote found in the article
        for (let lo = 0, hi = qn.length; lo <= hi;) { const mid = (lo + hi) >> 1; if (an.includes(qn.slice(0, mid))) { k = mid; lo = mid + 1; } else hi = mid - 1; }
        const at = k >= 12 ? an.indexOf(qn.slice(0, k)) : -1;
        const rawAt = at >= 0 ? (r.body ?? "").toLowerCase().indexOf(qn.slice(0, Math.min(k, 25))) : -1;
        return {
          id: r.id, symbol: r.symbol, source: r.source_key, headline: r.headline, url: r.url, quote: r.quote,
          matched_chars: k, quote_chars: qn.length, found_now: quoteFound(r.quote ?? "", r.body ?? ""),
          quote_after_break: qn.slice(k, k + 60), article_after_break: at >= 0 ? an.slice(at + k, at + k + 60) : null,
          article_raw_near: rawAt >= 0 ? JSON.stringify((r.body ?? "").slice(rawAt, rawAt + qn.length + 80)) : null,
          body_chars: (r.body ?? "").length,
        };
      });
      return Response.json({ ok: true, count: out.length, misses: out });
    }
    if (action === "report_html") {
      // Read-only: the evening report exactly as it would be sent now, as HTML. Sends nothing.
      const { rules, version } = await getActiveRules();
      const data = await buildReportData({ rules, rulesVersion: version, kind: "daily", now: new Date(), aiHealthy: true, dashboardUrl: process.env.PUBLIC_URL });
      return new Response(reportHtml(data), { headers: { "content-type": "text/html; charset=utf-8", "x-report-subject": encodeURIComponent(reportSubject(data)) } });
    }
    if (action === "report") {
      const { rules, version } = await getActiveRules();
      const onlyTo = new URL(req.url).searchParams.get("to") ?? undefined;
      const r = await sendReport({ rules, rulesVersion: version, kind: "daily", now: new Date(), aiHealthy: true, dashboardUrl: process.env.PUBLIC_URL, onlyTo });
      return Response.json({ ok: true, subject: r.subject, sent_to: r.to });
    }
    if (action === "protection") {
      // Read-only: for each position, the stop coverage the old check saw (open orders, no legs) vs the new one (legs included).
      const after = new Date(Date.now() - 10 * 86400000).toISOString();
      const [positions, flatOpen, nestedOpen, recent] = await Promise.all([
        alpaca.positions(), alpaca.orders({ status: "open", nested: false }), alpaca.orders({ status: "open", nested: true }), alpaca.orders({ status: "all", nested: true, after }),
      ]);
      const live = liveSellOrders([...nestedOpen, ...recent]);
      return Response.json({ ok: true, positions: positions.map((p) => {
        const oldSells = flatOpen.filter((o) => o.symbol === p.symbol && o.side === "sell");
        const newSells = live.filter((o) => o.symbol === p.symbol);
        return { symbol: p.symbol, qty: Number(p.qty), old_check_stop_qty: stopCoverage(oldSells), new_check_stop_qty: stopCoverage(newSells),
          live_sell_orders: newSells.map((o) => `${o.type} ${o.status} qty ${o.qty}${o.stop_price ? " stop " + o.stop_price : ""}${o.limit_price ? " limit " + o.limit_price : ""}`) };
      }) });
    }
    if (action === "fix_news_link") {
      // Correct one trade's news link when the feed gave a page that is not the article (e.g. a list page).
      // Guarded: exactly one trade for the symbol must have the old link, and the new link must be https and open.
      const sp = new URL(req.url).searchParams;
      const symbol = (sp.get("symbol") ?? "").toUpperCase(), from = sp.get("from") ?? "", to = sp.get("to") ?? "";
      if (!symbol || !from || !/^https:\/\/[^\s]+$/.test(to)) return Response.json({ ok: false, error: "need symbol, from and an https to" }, { status: 400 });
      const rows = await q<{ id: number }>(`SELECT id FROM trades WHERE symbol=$1 AND news_url=$2 AND status NOT IN ('failed','cancelled')`, [symbol, from]);
      if (rows.length !== 1) return Response.json({ ok: false, error: `expected exactly one ${symbol} trade with that link, found ${rows.length}` }, { status: 409 });
      if (!(await linkOpens(to))) return Response.json({ ok: false, error: "the new link does not open" }, { status: 422 });
      const id = rows[0].id;
      await q(`UPDATE trades SET news_url=$2, note = COALESCE(note,'') || $3, updated_at=now() WHERE id=$1`,
        [id, to, ` news link corrected (feed gave a list page: ${from});`]);
      const items = await q<{ id: number }>(`UPDATE news_items SET url=$2, link_ok=true WHERE url=$1 AND $3 = ANY(symbols) RETURNING id`, [from, to, symbol]);
      return Response.json({ ok: true, trade_id: id, news_items_updated: items.length, from, to });
    }
    if (action === "trade_links") {
      // Read-only: the link each trade shows on the dashboards and in the report, and whether it opens right now.
      const rows = await q<{ symbol: string; status: string; news_url: string; headline: string | null; link_ok: boolean | null }>(
        `SELECT t.symbol, t.status, t.news_url,
                (SELECT n.headline FROM news_items n WHERE n.url = t.news_url ORDER BY n.id LIMIT 1) AS headline,
                (SELECT bool_or(n.link_ok) FROM news_items n WHERE n.url = t.news_url) AS link_ok
           FROM trades t WHERE t.status NOT IN ('failed','cancelled') ORDER BY t.id`);
      const out = await Promise.all(rows.map(async (r) => {
        const shown = newsHref(r.news_url, r.headline, r.link_ok);
        return { symbol: r.symbol, status: r.status, shown, is_stored_url: shown === r.news_url, link_ok_at_buy: r.link_ok, opens_now: shown ? await linkOpens(shown) : false };
      }));
      return Response.json({ ok: true, trades: out });
    }
    if (action === "report_since") return Response.json({ ok: true, since: await reportSince() });
    if (action === "alert") {
      await alertTeam(`test-${Date.now()}`, "Anchorline alert test, nothing is wrong", "This is a test of the Anchorline team alert. Nothing is wrong.");
      return Response.json({ ok: true, sent_to: "ALERT_TO" });
    }
    if (action === "order_probe") return Response.json(await orderProbe());
    if (action === "preview") return Response.json({ ok: true, log: await buyPreview() });
    if (action === "cron_check") return Response.json({ ok: true, result: await cronCheck() });
    if (action === "cron_setup") {
      const base = process.env.PUBLIC_URL?.trim() || `https://${req.headers.get("host")}`;
      return Response.json({ ok: true, base, result: await cronSetup(base) });
    }
    if (action === "requeue") {
      // Put back items that were marked read but produced no signal (e.g. after a reader bug), for a fresh read.
      const rows = await q(`UPDATE news_items n SET status='new', ai_attempts=0 WHERE status='read'
        AND NOT EXISTS (SELECT 1 FROM signals s WHERE s.news_id=n.id) RETURNING id`);
      return Response.json({ ok: true, requeued: rows.length });
    }
    if (action === "status") {
      const [news, signals, trades, emails, runs, ai, top] = await Promise.all([
        q(`SELECT source_key, status, count(*)::int n FROM news_items GROUP BY 1,2 ORDER BY 1,2`),
        q(`SELECT status, count(*)::int n FROM signals GROUP BY 1 ORDER BY 1`),
        q(`SELECT status, count(*)::int n FROM trades GROUP BY 1 ORDER BY 1`),
        q(`SELECT count(*)::int n FROM emails`),
        q(`SELECT job, success, started_at::text, left(summary, 400) summary FROM runs ORDER BY id DESC LIMIT 5`),
        q(`SELECT count(*)::int calls, sum(cost_usd)::float cost, sum(CASE WHEN ok THEN 0 ELSE 1 END)::int failed FROM ai_calls WHERE called_at > now() - interval '24 hours'`),
        q(`SELECT s.symbol, s.event_type, s.direction, s.materiality, s.confidence::float, s.score::float, s.status, left(coalesce(s.reject_reason,''),120) reject, n.source_key, left(n.headline,100) headline
             FROM signals s JOIN news_items n ON n.id=s.news_id ORDER BY s.score DESC NULLS LAST LIMIT 12`),
      ]);
      return Response.json({ ok: true, news, signals, trades, emails_stored: emails[0]?.n ?? 0, runs, ai_24h: ai[0], top_signals: top });
    }
    return Response.json({ ok: false, error: "unknown action" }, { status: 404 });
  } catch (e) {
    return Response.json({ ok: false, error: redact(String((e as Error).message)).slice(0, 500) }, { status: 500 });
  }
}
