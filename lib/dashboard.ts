import { q, one } from "./db";
import { alpaca } from "./alpaca";
import { getSessions, latestPrices } from "./market";
import { getActiveRules } from "./rules";
import { dayStr } from "./time";
import { sellByDate } from "./exitPolicy";
import { kvGet } from "./ops";
import { env } from "./env";
import { sectorOf } from "./news";

/** Everything the three dashboards show, read in one go. Each part fails on its own. */
const n = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
let errors: string[] = [];
async function safe<T>(p: Promise<T>, fallback: T, label = "data"): Promise<T> {
  try { return await p; } catch (e) { errors.push(`${label}: ${(e as Error).message.slice(0, 160)}`); return fallback; }
}

export interface Holding { symbol: string; qty: number; avg: number; price: number; value: number; pnl: number; pnlPct: number; buyDay: string | null; exitBy: string | null; reason: string | null; url: string | null; headline: string | null; linkOk: boolean | null; stop: number | null; target: number | null }

export async function loadDashboard() {
  errors = [];
  const [acct, positions, start, latest, spyNow] = await Promise.all([
    safe(alpaca.account(), null),
    safe(alpaca.positions(), []),
    safe(one<{ equity: string; spy_price: string | null; taken_at: string }>(`SELECT equity, spy_price, taken_at::text FROM snapshots WHERE kind='start' ORDER BY id LIMIT 1`), null),
    safe(one<{ equity: string; cash: string; taken_at: string }>(`SELECT equity, cash, taken_at::text FROM snapshots ORDER BY id DESC LIMIT 1`), null),
    safe(latestPrices(["SPY"]).then((p) => p.SPY ?? null), null),
  ]);
  const equity = n(acct?.equity) ?? n(latest?.equity) ?? 100000;
  const cash = n(acct?.cash) ?? n(latest?.cash) ?? 100000;
  const startEquity = n(start?.equity) ?? 100000;
  const startSpy = n(start?.spy_price);
  const portfolioPct = (equity / startEquity - 1) * 100;
  const spyPct = startSpy && spyNow ? (spyNow / startSpy - 1) * 100 : null;
  const dayPct = acct && n(acct.last_equity) ? (equity / Number(acct.last_equity) - 1) * 100 : null;

  const trades = await safe(q<Record<string, unknown>>(
    `SELECT id, trade_date::text, symbol, source_key, second_source_key, event_type, reason, quote, news_url, score::float, rules_version, status,
            qty_planned, qty_filled, limit_price::float, stop_price::float, target_price::float, buy_price::float, buy_time::text, buy_day::text, exit_by::text,
            sell_price::float, sell_time::text, sell_reason, pnl_usd::float, pnl_pct::float, spy_return_pct::float, excess_pct::float, outcome, note,
            (SELECT n.headline FROM news_items n WHERE n.url = trades.news_url ORDER BY n.id LIMIT 1) AS headline,
            (SELECT bool_or(n.link_ok) FROM news_items n WHERE n.url = trades.news_url) AS link_ok
       FROM trades ORDER BY id DESC LIMIT 200`), [], "trades");
  // "Sell by" is worked out from the rules in force now, not the date stored when the order filled.
  const [sessions, active] = await Promise.all([safe(getSessions(), [], "calendar"), safe(getActiveRules(), null, "rules")]);
  const sellBy = (buyDay: unknown, stored: unknown): string | null =>
    buyDay && active && sessions.length ? sellByDate(sessions, dayStr(buyDay)!, active.rules) : ((stored as string) ?? null);
  const bySymbolOpen = new Map(trades.filter((t) => ["open", "pending", "closing"].includes(String(t.status))).map((t) => [String(t.symbol), t]));
  const holdings: Holding[] = positions.map((p) => {
    const t = bySymbolOpen.get(p.symbol);
    return {
      symbol: p.symbol, qty: Number(p.qty), avg: Number(p.avg_entry_price), price: Number(p.current_price), value: Number(p.market_value),
      pnl: Number(p.unrealized_pl), pnlPct: Number(p.unrealized_plpc) * 100, buyDay: (t?.buy_day as string) ?? null, exitBy: t ? sellBy(t.buy_day, t.exit_by) : null,
      reason: (t?.reason as string) ?? null, url: (t?.news_url as string) ?? null, headline: (t?.headline as string) ?? null, linkOk: (t?.link_ok as boolean | null) ?? null, stop: (t?.stop_price as number) ?? null, target: (t?.target_price as number) ?? null,
    };
  });
  const closed = trades.filter((t) => t.status === "closed");

  // Value chart: portfolio and SPY indexed to 100 at the start snapshot, at most ~150 points.
  const snaps = await safe(q<{ taken_at: string; equity: string; spy_price: string | null }>(
    `SELECT taken_at::text, equity, spy_price FROM snapshots WHERE taken_at >= now() - interval '10 days' ORDER BY taken_at`), [], "chart");
  const step = Math.max(1, Math.ceil(snaps.length / 150));
  const series = snaps.filter((_, i) => i % step === 0 || i === snaps.length - 1).map((x) => ({
    t: x.taken_at, port: (Number(x.equity) / startEquity) * 100,
    spy: startSpy && x.spy_price ? (Number(x.spy_price) / startSpy) * 100 : null,
  }));

  // Industry of every traded stock (for the family preferences). Cached in company_info; missing ones are looked up once at the SEC.
  const syms = [...new Set([...trades.map((t) => String(t.symbol)), ...positions.map((p) => p.symbol)])];
  const sectors: Record<string, { desc: string | null; name: string | null }> = {};
  for (const r of await safe(q<{ symbol: string; sic_desc: string | null; name: string | null }>(`SELECT symbol, sic_desc, name FROM company_info WHERE symbol = ANY($1::text[])`, [syms]), [], "sectors"))
    sectors[r.symbol] = { desc: r.sic_desc, name: r.name };
  const missing = syms.filter((x) => !sectors[x]?.desc).slice(0, 12);
  await Promise.all(missing.map(async (x) => {
    try { const desc = await sectorOf(x); sectors[x] = { desc, name: sectors[x]?.name ?? null }; } catch { sectors[x] = sectors[x] ?? { desc: null, name: null }; }
  }));
  const wins = closed.filter((t) => t.outcome === "win").length;
  const losses = closed.filter((t) => t.outcome === "loss").length;
  const realised = closed.reduce((a, t) => a + (Number(t.pnl_usd) || 0), 0);

  const [rules, ruleHistory, emails, sources, events, trustLog, signals, runs, costByDay, costTotal, shadows] = await Promise.all([
    safe(one<{ version: number; data: Record<string, unknown>; created_at: string }>(`SELECT version, data, created_at::text FROM rules ORDER BY version DESC LIMIT 1`), null),
    safe(q<{ version: number; changed_by: string; summary: string; created_at: string }>(`SELECT version, changed_by, summary, created_at::text FROM rules ORDER BY version DESC LIMIT 20`), []),
    safe(q<Record<string, unknown>>(`SELECT id, from_addr, subject, received_at::text, auth_ok, is_karthik, class, action_taken, rules_version, replied FROM emails ORDER BY id DESC LIMIT 20`), []),
    safe(q<Record<string, unknown>>(`SELECT key, name, starting_trust::float, wins::float, losses::float, current_trust::float, enabled FROM sources ORDER BY current_trust DESC`), []),
    safe(q<Record<string, unknown>>(`SELECT event_type, wins::float, losses::float, multiplier::float FROM event_multipliers ORDER BY multiplier DESC`), []),
    safe(q<Record<string, unknown>>(`SELECT kind, key, old_value::float, new_value::float, credit::float, outcome, trade_id, shadow_id, created_at::text FROM trust_history ORDER BY id DESC LIMIT 20`), []),
    safe(q<Record<string, unknown>>(`SELECT s.symbol, s.event_type, s.direction, s.materiality, s.confidence::float, s.score::float, s.status, s.reject_reason, n.source_key, n.headline, n.url, n.link_ok, s.created_at::text
             FROM signals s JOIN news_items n ON n.id=s.news_id WHERE s.created_at > now() - interval '24 hours' ORDER BY s.score DESC NULLS LAST LIMIT 25`), []),
    safe(q<Record<string, unknown>>(`SELECT job, started_at::text, success, left(summary, 300) summary FROM runs ORDER BY id DESC LIMIT 12`), []),
    safe(q<{ day: string; calls: number; cost: number; failed: number }>(
      `SELECT (called_at AT TIME ZONE 'Asia/Kolkata')::date::text AS day, count(*)::int AS calls, COALESCE(sum(cost_usd),0)::float AS cost, sum(CASE WHEN ok THEN 0 ELSE 1 END)::int AS failed
         FROM ai_calls GROUP BY 1 ORDER BY 1 DESC LIMIT 14`), [], "cost by day"),
    safe(one<{ cost: number; calls: number }>(`SELECT COALESCE(sum(cost_usd),0)::float cost, count(*)::int calls FROM ai_calls`), null),
    safe(q<Record<string, unknown>>(`SELECT symbol, source_key, event_type, entry_time::text, entry_price::float, exit_price::float, excess_pct::float, outcome FROM shadow_trades ORDER BY id DESC LIMIT 15`), []),
  ]);
  // Who may instruct the system and who receives reports (addresses masked on these public pages).
  const tryList = (f: () => string[]) => { try { return f(); } catch { return []; } };
  const senders = tryList(() => env.instructionSenders);
  const reportRules = ((rules?.data as { report_to?: string[] })?.report_to ?? []).map((x) => x.toLowerCase());
  const recipients = [...new Set([...tryList(() => env.reportRecipients), ...reportRules])];
  const perSender = await safe(q<{ from_addr: string; n: number; last_at: string; last_subject: string; last_action: string | null; refused: number }>(
    `SELECT from_addr, count(*)::int AS n, max(received_at)::text AS last_at,
            (array_agg(subject ORDER BY id DESC))[1] AS last_subject, (array_agg(action_taken ORDER BY id DESC))[1] AS last_action,
            sum(CASE WHEN class='refused' THEN 1 ELSE 0 END)::int AS refused
       FROM emails GROUP BY from_addr`), [], "emails by sender");
  const contacts = {
    senders: senders.map((a) => { const s = perSender.find((p) => p.from_addr === a); return { address: maskEmail(a), instructions: s?.n ?? 0, refused: s?.refused ?? 0, lastAt: s?.last_at ?? null, lastSubject: s?.last_subject ?? null, lastAction: s?.last_action ?? null }; }),
    recipients: recipients.map((a) => ({ address: maskEmail(a), addedByEmail: reportRules.includes(a) && !tryList(() => env.reportRecipients).includes(a) })),
    alerts: (() => { try { return env.alertTo ? maskEmail(env.alertTo) : null; } catch { return null; } })(),
    reportTime: String((rules?.data as { report_time_ist?: string })?.report_time_ist ?? "19:30"),
  };
  const lastTick = runs.find((r) => r.job === "tick" && r.success);
  const lastTickAgeMin = lastTick ? Math.round((Date.now() - new Date(String(lastTick.started_at)).getTime()) / 60000) : null;
  const lastInbox = await safe(one<{ started_at: string }>(`SELECT started_at::text FROM runs WHERE job='inbox' AND success ORDER BY started_at DESC LIMIT 1`), null, "inbox runs");
  const lastInboxAgeMin = lastInbox ? Math.round((Date.now() - new Date(lastInbox.started_at).getTime()) / 60000) : null;
  const aiHealth = await safe(kvGet<{ ok: boolean; at: string }>("health:ai"), null, "ai health");

  return {
    asOf: new Date().toISOString(), dryRun: env.dryRun, accountNumber: acct?.account_number ?? null,
    equity, cash, startEquity, portfolioPct, spyPct, dayPct, cashPct: (cash / equity) * 100,
    holdings, trades, closed, wins, losses, realised, completedTarget: 20,
    rules, ruleHistory, emails, sources, events, trustLog, signals, runs, costByDay, costTotal, shadows, lastTickAgeMin, lastInboxAgeMin, aiHealth, contacts, sectors, series, errors: [...errors],
  };
}
export type Dashboard = Awaited<ReturnType<typeof loadDashboard>>;

/** "nupur@rggindia.in" -> "nu***@rggindia.in": enough to recognise, not enough to harvest. */
export function maskEmail(a: string): string {
  const [user, domain] = a.split("@");
  if (!domain) return "***";
  return `${user.slice(0, 2)}***@${domain}`;
}
