import { alpaca } from "./alpaca";
import { one, q } from "./db";
import { env } from "./env";
import { sendMail } from "./mail";
import { getSessions, latestPrices } from "./market";
import { sellByDate } from "./exitPolicy";
import type { Rules } from "./rules";
import { newsHref } from "./links";
import { reportHtml, reportSubject, reportText, type ReportData } from "./reportFormat";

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


const istLabel = (d: Date, withTime: boolean) => new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", ...(withTime ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}),
}).format(d);
const pgTime = (t: string) => new Date(t.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00"));

/** Gather everything the evening report shows. Read-only. */
export async function buildReportData(args: { rules: Rules; rulesVersion: number; kind: "daily" | "closing"; now: Date; aiHealthy: boolean | null; dashboardUrl?: string }): Promise<ReportData> {
  const { rules, rulesVersion, kind, now, aiHealthy } = args;
  const sinceT = await reportSince();

  const acct = await alpaca.account();
  const equity = num(acct.equity), cash = num(acct.cash), lastEq = num(acct.last_equity);
  const start = await one<{ equity: string; spy_price: string | null }>(`SELECT equity, spy_price FROM snapshots WHERE kind='start' ORDER BY taken_at LIMIT 1`);
  const startEq = start ? num(start.equity) : 100000;
  const spyNow = (await latestPrices(["SPY"]).catch(() => ({} as Record<string, number>))).SPY ?? null;
  const spyStart = start?.spy_price ? num(start.spy_price) : null;

  const bought = await q<{ symbol: string; qty_filled: number; qty_planned: number; buy_price: string | null; limit_price: string; reason: string; news_url: string; status: string; headline: string | null; link_ok: boolean | null }>(
    `SELECT t.symbol, t.qty_filled, t.qty_planned, t.buy_price, t.limit_price, t.reason, t.news_url, t.status,
            (SELECT n.headline FROM news_items n WHERE n.url = t.news_url ORDER BY n.id LIMIT 1) AS headline,
            (SELECT bool_or(n.link_ok) FROM news_items n WHERE n.url = t.news_url) AS link_ok
       FROM trades t WHERE t.created_at > $1 AND t.status NOT IN ('failed','cancelled') ORDER BY t.created_at`, [sinceT]);
  const sold = await q<{ symbol: string; pnl_usd: string | null; pnl_pct: string | null; sell_reason: string }>(
    `SELECT symbol, pnl_usd, pnl_pct, sell_reason FROM trades WHERE status='closed' AND sell_time > $1 ORDER BY sell_time`, [sinceT]);
  const open = await q<{ symbol: string; qty_filled: number; buy_price: string; buy_day: string | null; exit_by: string | null }>(
    `SELECT symbol, qty_filled, buy_price, buy_day::text, exit_by::text FROM trades WHERE status IN ('open','closing') ORDER BY buy_time`);
  // Shares held now (after any trim), from the broker; falls back to shares bought.
  const held = await alpaca.positions().then((ps) => new Map(ps.map((p) => [p.symbol, num(p.qty)]))).catch(() => new Map<string, number>());
  // "Sell by" under the rules in force now (not the date stored when the order filled).
  const sessions = await getSessions(now).catch(() => []);
  const sellBy = (o: { buy_day: string | null; exit_by: string | null }) =>
    o.buy_day && sessions.length ? sellByDate(sessions, o.buy_day.slice(0, 10), rules) : o.exit_by;
  const prices = await latestPrices(open.map((o) => o.symbol)).catch(() => ({} as Record<string, number>));
  const rulesChanged = await q<{ version: number; summary: string }>(`SELECT version, summary FROM rules WHERE created_at > $1 AND version > 1 ORDER BY version`, [sinceT]);
  const emails = await q<{ from_addr: string; subject: string; action_taken: string | null }>(
    `SELECT from_addr, subject, action_taken FROM emails WHERE created_at > $1 AND is_karthik ORDER BY created_at`, [sinceT]);
  const learned = await q<{ kind: string; key: string; old_value: string; new_value: string }>(`SELECT kind, key, old_value, new_value FROM trust_history WHERE created_at > $1 ORDER BY created_at`, [sinceT]);
  const cands = await q<{ symbol: string; score: string; reason: string; url: string; headline: string; status: string; link_ok: boolean | null }>(
    `SELECT s.symbol, s.score, s.reason, n.url, n.headline, n.link_ok, s.status FROM signals s JOIN news_items n ON n.id=s.news_id
      WHERE s.status IN ('candidate','shadow') AND s.created_at > now() - interval '18 hours' ORDER BY s.score DESC LIMIT 5`);
  const read = await one<{ n: string; best: string | null }>(`SELECT COUNT(*) n, MAX(score) best FROM signals WHERE created_at > $1`, [sinceT]);
  const itemsRead = await one<{ n: string }>(`SELECT COUNT(*) n FROM news_items WHERE fetched_at > $1`, [sinceT]);
  const completed = await one<{ n: string }>(`SELECT COUNT(*) n FROM trades WHERE status='closed'`);

  // Net change per learned item (several updates to one source collapse into first old -> last new).
  const learnedNet = new Map<string, { kind: string; key: string; oldValue: number; newValue: number }>();
  for (const l of learned) {
    const k = `${l.kind}:${l.key}`;
    const prev = learnedNet.get(k);
    learnedNet.set(k, { kind: l.kind, key: l.key, oldValue: prev ? prev.oldValue : num(l.old_value), newValue: num(l.new_value) });
  }

  // The dashboard address the team uses (PUBLIC_URL overrides it if set).
  const dashboard = args.dashboardUrl || process.env.PUBLIC_URL || "https://anchorline-pilot-mesa-8ce2.vercel.app";

  return {
    kind, dateLabel: istLabel(now, false), sinceLabel: istLabel(pgTime(sinceT), true), dryRun: env.dryRun,
    equity, dayPct: lastEq ? (equity / lastEq - 1) * 100 : null, sincePct: (equity / startEq - 1) * 100,
    spyPct: spyNow && spyStart ? (spyNow / spyStart - 1) * 100 : null,
    cash, cashPct: equity ? (cash / equity) * 100 : 0, completed: num(completed?.n), completedTarget: 20,
    bought: bought.map((b) => ({ symbol: b.symbol, shares: b.qty_filled || b.qty_planned, price: num(b.buy_price ?? b.limit_price), why: b.reason,
      href: newsHref(b.news_url, b.headline, b.link_ok), dryRun: b.status === "dry_run" })),
    sold: sold.map((s) => ({ symbol: s.symbol, pnlUsd: num(s.pnl_usd), pnlPct: num(s.pnl_pct), reason: s.sell_reason })),
    open: open.map((o) => ({ symbol: o.symbol, shares: held.get(o.symbol) ?? o.qty_filled, pnlPct: prices[o.symbol] ? (prices[o.symbol] / num(o.buy_price) - 1) * 100 : null, sellBy: sellBy(o) })),
    rulesVersion, ruleChanges: rulesChanged.map((r) => ({ version: r.version, summary: r.summary })),
    emails: emails.map((e) => ({ from: e.from_addr, subject: e.subject, action: e.action_taken ?? "" })),
    learned: [...learnedNet.values()].filter((l) => Math.abs(l.newValue - l.oldValue) >= 0.005),
    candidates: cands.map((c) => ({ symbol: c.symbol, score: num(c.score), why: c.reason, href: newsHref(c.url, c.headline, c.link_ok), lowTrust: c.status === "shadow" })),
    activity: { itemsRead: num(itemsRead?.n), scored: num(read?.n), best: read?.best ? num(read.best) : null, bar: rules.min_score, aiDown: aiHealthy === false },
    stopLossPct: rules.stop_loss_pct, takeProfitPct: rules.take_profit_pct, dashboardUrl: dashboard,
  };
}

/**
 * Build and send the evening report (HTML with a plain-text fallback). Returns the subject and recipients.
 * A test send (onlyTo) goes to one configured recipient only, with exactly the same subject as the real report.
 */
export async function sendReport(args: { rules: Rules; rulesVersion: number; kind: "daily" | "closing"; now: Date; aiHealthy: boolean | null; dashboardUrl?: string; onlyTo?: string }) {
  // Always the configured recipients, plus any Karthik added by email.
  const all = [...new Set([...env.reportRecipients, ...args.rules.report_to.map((x) => x.toLowerCase())])];
  // A test send may go to one configured recipient only; never to an address outside the list.
  const only = args.onlyTo?.trim().toLowerCase();
  if (only && !all.includes(only)) throw new Error("onlyTo must be one of the configured report recipients");
  const to = only ? [only] : all;

  const data = await buildReportData(args);
  const subject = reportSubject(data);
  await sendMail({ to, subject, text: reportText(data), html: reportHtml(data) });
  return { subject, to };
}
