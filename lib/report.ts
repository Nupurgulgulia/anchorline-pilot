import { alpaca } from "./alpaca";
import { one, q } from "./db";
import { env } from "./env";
import { sendMail } from "./mail";
import { latestPrices } from "./market";
import type { Rules } from "./rules";

const usd = (x: number) => (x < 0 ? "-" : "") + "$" + Math.abs(x).toLocaleString("en-US", { maximumFractionDigits: 0 });
const pct = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}%`;
const num = (x: unknown) => (x == null ? 0 : Number(x));

/**
 * Start of the period this report covers: the previous report's time.
 * The job claims today's report row (done_at = now) BEFORE calling sendReport, so rows from the last
 * hour are ignored; otherwise "since" would equal now and every section would be empty.
 * Falls back to 24 hours when there is no earlier report, and never looks back more than 4 days.
 */
export async function reportSince(): Promise<string> {
  const r = await one<{ t: string }>(
    `SELECT GREATEST(COALESCE(MAX(done_at), now() - interval '24 hours'), now() - interval '4 days')::text AS t
       FROM daily_tasks WHERE task IN ('report','closing_report') AND done_at < now() - interval '1 hour'`);
  return r!.t;
}

/** Build and send the evening report. `kind` = daily | closing. Returns the subject. */
export async function sendReport(args: { rules: Rules; rulesVersion: number; kind: "daily" | "closing"; now: Date; aiHealthy: boolean | null; dashboardUrl?: string; onlyTo?: string }) {
  const { rules, rulesVersion, kind, now, aiHealthy } = args;
  const sinceT = await reportSince();

  const acct = await alpaca.account();
  const equity = num(acct.equity), cash = num(acct.cash), lastEq = num(acct.last_equity);
  const start = await one<{ equity: string; spy_price: string | null }>(`SELECT equity, spy_price FROM snapshots WHERE kind='start' ORDER BY taken_at LIMIT 1`);
  const startEq = start ? num(start.equity) : 100000;
  const spyNow = (await latestPrices(["SPY"]).catch(() => ({} as Record<string, number>))).SPY ?? null;
  const spyStart = start?.spy_price ? num(start.spy_price) : null;

  const bought = await q<{ symbol: string; qty_filled: number; qty_planned: number; buy_price: string | null; limit_price: string; reason: string; news_url: string; status: string }>(
    `SELECT symbol, qty_filled, qty_planned, buy_price, limit_price, reason, news_url, status FROM trades WHERE created_at > $1 AND status NOT IN ('failed','cancelled') ORDER BY created_at`, [sinceT]);
  const sold = await q<{ symbol: string; pnl_usd: string | null; pnl_pct: string | null; sell_reason: string }>(
    `SELECT symbol, pnl_usd, pnl_pct, sell_reason FROM trades WHERE status='closed' AND sell_time > $1 ORDER BY sell_time`, [sinceT]);
  const open = await q<{ symbol: string; qty_filled: number; buy_price: string; exit_by: string | null }>(
    `SELECT symbol, qty_filled, buy_price, exit_by::text FROM trades WHERE status IN ('open','closing') ORDER BY buy_time`);
  const prices = await latestPrices(open.map((o) => o.symbol)).catch(() => ({} as Record<string, number>));
  const rulesChanged = await q<{ version: number; summary: string; created_at: string }>(`SELECT version, summary, created_at::text FROM rules WHERE created_at > $1 AND version > 1 ORDER BY version`, [sinceT]);
  const emails = await q<{ from_addr: string; subject: string; class: string; action_taken: string }>(`SELECT from_addr, subject, class, action_taken FROM emails WHERE created_at > $1 ORDER BY created_at`, [sinceT]);
  const learned = await q<{ kind: string; key: string; old_value: string; new_value: string }>(`SELECT kind, key, old_value, new_value FROM trust_history WHERE created_at > $1 ORDER BY created_at`, [sinceT]);
  const cands = await q<{ symbol: string; score: string; reason: string; url: string; status: string; reject_reason: string | null }>(
    `SELECT s.symbol, s.score, s.reason, n.url, s.status, s.reject_reason FROM signals s JOIN news_items n ON n.id=s.news_id
      WHERE s.status IN ('candidate','shadow') AND s.created_at > now() - interval '18 hours' ORDER BY s.score DESC LIMIT 8`);
  const read = await one<{ n: string; best: string | null }>(`SELECT COUNT(*) n, MAX(score) best FROM signals WHERE created_at > $1`, [sinceT]);
  const itemsRead = await one<{ n: string }>(`SELECT COUNT(*) n FROM news_items WHERE fetched_at > $1`, [sinceT]);
  const completed = await one<{ n: string }>(`SELECT COUNT(*) n FROM trades WHERE status='closed'`);

  const dateLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(now);
  const subject = `Anchorline pilot, ${dateLabel}: ${kind === "closing" ? "closing report, " : ""}bought ${bought.length}, sold ${sold.length}`;
  const L: string[] = [];
  L.push(env.dryRun ? "NOTE: the system is in DRY RUN mode. No orders are being sent to Alpaca.\n" : "");
  const sinceLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(sinceT.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")));
  L.push(`Covers everything since the last report (${sinceLabel} IST).\n`);
  L.push(`1. PORTFOLIO`);
  L.push(`Value ${usd(equity)} | since yesterday ${pct(lastEq ? (equity / lastEq - 1) * 100 : 0)} | since start ${pct((equity / startEq - 1) * 100)}` +
    (spyNow && spyStart ? ` | S&P 500 (SPY) since start ${pct((spyNow / spyStart - 1) * 100)}` : ""));
  L.push(`Cash ${usd(cash)} (${((cash / equity) * 100).toFixed(1)}%). Completed trades so far: ${completed?.n ?? 0}.`);
  L.push(`\n2. BOUGHT`);
  if (!bought.length) L.push("Nothing was bought.");
  for (const b of bought) L.push(`- ${b.symbol}: ${b.qty_filled || b.qty_planned} shares at $${num(b.buy_price ?? b.limit_price).toFixed(2)}${b.status === "dry_run" ? " (dry run)" : ""}. ${b.reason}\n  News: ${b.news_url}`);
  L.push(`\n3. SOLD`);
  if (!sold.length) L.push("Nothing was sold.");
  for (const s of sold) L.push(`- ${s.symbol}: ${usd(num(s.pnl_usd))} (${pct(num(s.pnl_pct))}), reason: ${s.sell_reason}`);
  L.push(`\n4. STILL OPEN`);
  if (!open.length) L.push("No open positions.");
  for (const o of open) {
    const p = prices[o.symbol];
    L.push(`- ${o.symbol}: ${o.qty_filled} shares, ${p ? pct((p / num(o.buy_price) - 1) * 100) : "price n/a"}, sell by ${o.exit_by ?? "n/a"}`);
  }
  L.push(`\n5. RULE CHANGES AND EMAILS`);
  L.push(`Active rules: version ${rulesVersion}.`);
  for (const r of rulesChanged) L.push(`- v${r.version}: ${r.summary}`);
  for (const e of emails) L.push(`- Email from ${e.from_addr} "${e.subject}": ${e.class}; ${e.action_taken ?? ""}`);
  if (!rulesChanged.length && !emails.length) L.push("No changes and no emails.");
  L.push(`\n6. WHAT THE SYSTEM LEARNED`);
  if (!learned.length) L.push("No trust or event scores moved.");
  for (const l of learned) L.push(`- ${l.kind} ${l.key}: ${num(l.old_value).toFixed(3)} -> ${num(l.new_value).toFixed(3)}`);
  L.push(`\n7. TONIGHT'S CANDIDATES`);
  if (!cands.length) L.push("None yet. New news is read every few minutes during the session.");
  for (const c of cands) L.push(`- ${c.symbol} score ${num(c.score).toFixed(2)}${c.status === "shadow" ? " (low-trust source, needs a second source)" : ""}: ${c.reason}\n  ${c.url}`);
  if (!bought.length && !sold.length) {
    L.push(`\nQUIET DAY: Nothing was done. ${itemsRead?.n ?? 0} news items collected, ${read?.n ?? 0} readings scored, best score ${read?.best ? num(read.best).toFixed(2) : "n/a"} against a bar of ${rules.min_score.toFixed(2)}.` +
      (aiHealthy === false ? " The AI reader was unavailable at times, so no new buys were made then; exits kept running." : ""));
  }
  if (args.dashboardUrl) L.push(`\nDashboard: ${args.dashboardUrl}`);
  L.push(`\nThis is a paper-trading pilot. Nothing here is investment advice.`);

  // Always the configured recipients, plus any Karthik added by email.
  const all = [...new Set([...env.reportRecipients, ...rules.report_to.map((x) => x.toLowerCase())])];
  // A test send may go to one configured recipient only; never to an address outside the list.
  const only = args.onlyTo?.trim().toLowerCase();
  if (only && !all.includes(only)) throw new Error("onlyTo must be one of the configured report recipients");
  const to = only ? [only] : all;
  await sendMail({ to, subject: only ? `[TEST] ${subject}` : subject, text: L.join("\n") });
  return { subject, to };
}
