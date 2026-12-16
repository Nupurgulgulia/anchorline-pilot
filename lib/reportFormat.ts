/**
 * Evening report: pure formatting (no database, no network) so it can be tested.
 * Produces the subject, an HTML body (inline styles + tables only, Gmail-safe, max 640px) and a plain-text fallback.
 */

export interface ReportData {
  kind: "daily" | "closing";
  dateLabel: string;            // "16 Dec"
  sinceLabel: string;           // "15 Dec, 19:30"
  dryRun: boolean;
  equity: number;
  dayPct: number | null;        // vs yesterday's close
  sincePct: number;
  spyPct: number | null;
  cash: number;
  cashPct: number;
  completed: number;
  completedTarget: number;
  bought: { symbol: string; shares: number; price: number; why: string; href: string | null; dryRun?: boolean }[];
  sold: { symbol: string; pnlUsd: number; pnlPct: number; reason: string }[];
  open: { symbol: string; shares: number; pnlPct: number | null; sellBy: string | null }[];
  rulesVersion: number;
  ruleChanges: { version: number; summary: string }[];
  emails: { from: string; subject: string; action: string }[];
  learned: { kind: string; key: string; oldValue: number; newValue: number }[];
  candidates: { symbol: string; score: number; why: string; href: string | null; lowTrust: boolean }[];
  activity: { itemsRead: number; scored: number; best: number | null; bar: number; aiDown: boolean };
  stopLossPct: number;
  takeProfitPct: number;
  dashboardUrl: string | null;
}

// ---------- plain-English helpers ----------

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const countWord = (n: number) => (n >= 0 && n < WORDS.length ? WORDS[n] : String(n));
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const usd = (x: number, d = 0) => `${x < 0 ? "-" : ""}$${Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const signedUsd = (x: number) => `${x > 0 ? "+" : ""}${usd(x)}`;
const pct = (x: number, d = 2) => `${x > 0 ? "+" : ""}${x.toFixed(d)}%`;

/** First sentence, without the internal "Score 0.47 (sec_8k)" tail, capped in length. */
export function oneSentence(s: string | null | undefined, max = 160): string {
  const clean = String(s ?? "").replace(/\s*Score \d[\d.]*\s*\([^)]*\)\.?\s*$/i, "").replace(/\s+/g, " ").trim();
  const m = clean.match(/^.*?[.!?](\s|$)/);
  const first = (m ? m[0] : clean).trim();
  return first.length > max ? first.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : first;
}

/** Why a stock was sold, in plain words. */
export function sellReasonWords(reason: string, stopLossPct: number, takeProfitPct: number): string {
  switch (reason) {
    case "target": return `hit the ${takeProfitPct}% profit target`;
    case "stop": return `hit its stop-loss (set ${stopLossPct}% below the order price), so it was sold to limit the loss`;
    case "time": return "reached the end of its holding time";
    case "bad_news": return "sold early after bad news about the company";
    case "trim": return "trimmed to stay under the limit per stock";
    case "rule_change": return "sold after a rule change";
    case "sell_all": return "sold because Karthik asked to sell everything";
    case "week_end": return "sold before the weekend, as planned";
    case "banned": return "sold because the stock was put on the banned list";
    case "system_fault": return "sold for safety after a system problem";
    case "manual": return "sold by hand";
    default: return reason ? reason.replace(/_/g, " ") : "sold";
  }
}

const SOURCE_NAMES: Record<string, string> = {
  sec_8k: "SEC company filings", benzinga: "Benzinga news", press_release: "company press releases", gov: "US government releases",
};
/** "Trust in SEC company filings rose from 0.47 to 0.53" */
export function learnedLine(l: ReportData["learned"][number]): string {
  const dir = l.newValue > l.oldValue ? "rose" : "fell";
  const what = l.kind === "source"
    ? `Trust in ${SOURCE_NAMES[l.key] ?? l.key.replace(/_/g, " ")}`
    : `Weight given to ${l.key.replace(/_/g, " ")} news`;
  return `${what} ${dir} from ${l.oldValue.toFixed(2)} to ${l.newValue.toFixed(2)}`;
}

/** True only when nothing at all happened since the last update. */
export function isQuiet(d: ReportData): boolean {
  return !d.bought.length && !d.sold.length && !d.ruleChanges.length && !d.emails.length && !d.learned.length;
}

function moveWords(dayPct: number | null): string | null {
  if (dayPct === null || !Number.isFinite(dayPct)) return null;
  if (Math.abs(dayPct) < 0.05) return "flat";
  return `${dayPct > 0 ? "up" : "down"} ${Math.abs(dayPct).toFixed(1)}%`;
}

function activityWords(b: number, s: number): string {
  if (b && s) return `${countWord(b)} ${plural(b, "stock", "stocks")} bought and ${countWord(s)} sold`;
  if (b) return `${countWord(b)} ${plural(b, "stock", "stocks")} bought`;
  if (s) return `${countWord(s)} ${plural(s, "stock", "stocks")} sold`;
  return "nothing bought or sold";
}

/** "Anchorline evening update, 16 Dec — up 0.1%, two stocks bought". No brackets, no colons, no test wording. */
export function reportSubject(d: ReportData): string {
  const head = `Anchorline ${d.kind === "closing" ? "end-of-week update" : "evening update"}, ${d.dateLabel}`;
  if (isQuiet(d)) return `${head} — a quiet day, nothing bought or sold`;
  const move = moveWords(d.dayPct);
  return `${head} — ${move ? move + ", " : ""}${activityWords(d.bought.length, d.sold.length)}`;
}

/** "Up 0.12% today, 2 stocks bought, 1 sold, cash 76%" */
export function verdictLine(d: ReportData): string {
  const day = d.dayPct === null ? "No change measured today" : Math.abs(d.dayPct) < 0.005 ? "Flat today" : `${d.dayPct > 0 ? "Up" : "Down"} ${Math.abs(d.dayPct).toFixed(2)}% today`;
  const b = d.bought.length, s = d.sold.length;
  const act = b || s ? `${b ? `${b} ${plural(b, "stock", "stocks")} bought` : "nothing bought"}, ${s ? `${s} sold` : "nothing sold"}` : "nothing bought or sold";
  return `${day}, ${act}, cash ${d.cashPct.toFixed(0)}%`;
}

// ---------- HTML ----------

const C = { ink: "#17151f", muted: "#6b6878", faint: "#9a97a6", line: "#ebe9f1", soft: "#f6f5fa", violet: "#6d4fe0", violetDeep: "#4b33b0", mint: "#b8f5cf", up: "#12804a", down: "#c0392b" };
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";

export const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const toneColor = (x: number | null) => (x === null ? C.ink : x > 0 ? C.up : x < 0 ? C.down : C.ink);
const link = (href: string | null, label = "Read") =>
  href ? `<a href="${esc(href)}" style="color:${C.violet};font-weight:600;text-decoration:none;">${esc(label)}</a>` : `<span style="color:${C.faint};">–</span>`;

function section(title: string, inner: string): string {
  return `<tr><td style="padding:20px 14px 0 14px;">
  <div style="${FONT}font-size:13px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;color:${C.violet};margin:0 0 10px 0;">${esc(title)}</div>
  ${inner}
</td></tr>`;
}

const grey = (s: string) => `<div style="${FONT}font-size:14px;color:${C.faint};">${esc(s)}</div>`;

function table(head: string[], rows: string[][], align: ("left" | "right")[] = []): string {
  const th = head.map((h, i) => `<th align="${align[i] ?? "left"}" style="${FONT}font-size:11px;font-weight:600;letter-spacing:0.5px;text-transform:uppercase;color:${C.faint};padding:8px 4px;border-bottom:1px solid ${C.line};">${esc(h)}</th>`).join("");
  const tr = rows.map((r) => `<tr>${r.map((c, i) => `<td align="${align[i] ?? "left"}" valign="top" style="${FONT}font-size:14px;color:${C.ink};padding:9px 4px;border-bottom:1px solid ${C.line};line-height:1.4;">${c}</td>`).join("")}</tr>`).join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">${`<tr>${th}</tr>`}${tr}</table>`;
}

function box(label: string, value: string, note: string, color: string = C.ink): string {
  return `<td width="25%" valign="top" style="padding:3px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.soft};border-radius:12px;"><tr><td style="padding:10px 8px;">
    <div style="${FONT}font-size:9px;letter-spacing:0.4px;text-transform:uppercase;color:${C.muted};">${esc(label)}</div>
    <div style="${FONT}font-size:17px;font-weight:800;color:${color};margin-top:4px;">${esc(value)}</div>
    <div style="${FONT}font-size:11px;color:${C.muted};margin-top:2px;">${esc(note)}</div>
  </td></tr></table>
</td>`;
}

export function reportHtml(d: ReportData): string {
  const s: string[] = [];

  s.push(`<tr><td style="background:${C.violet};background-image:linear-gradient(160deg,#8b6cf0,${C.violetDeep});padding:24px 16px;border-radius:16px 16px 0 0;">
  <div style="${FONT}font-size:12px;letter-spacing:1.4px;text-transform:uppercase;color:#e4dcff;">${esc(d.kind === "closing" ? "End-of-week update" : "Evening update")} · ${esc(d.dateLabel)}</div>
  <div style="${FONT}font-size:28px;font-weight:800;color:#ffffff;margin:6px 0 8px 0;letter-spacing:-0.5px;">Anchorline pilot</div>
  <div style="${FONT}font-size:16px;color:#ffffff;line-height:1.4;">${esc(verdictLine(d))}</div>
  <div style="${FONT}font-size:12px;color:#e4dcff;margin-top:8px;">Covers everything since the last update (${esc(d.sinceLabel)} IST).</div>
</td></tr>`);

  if (d.dryRun) s.push(`<tr><td style="padding:12px 14px 0 14px;"><div style="${FONT}font-size:13px;background:#fff4dd;color:#7a5200;border-radius:10px;padding:10px 12px;">Practice mode is on: no orders are being sent to the broker.</div></td></tr>`);

  s.push(`<tr><td style="padding:14px 11px 0 11px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
  ${box("Portfolio value", usd(d.equity), "paper money")}
  ${box("Since start", pct(d.sincePct), d.spyPct === null ? "S&P 500 n/a" : `S&P 500 ${pct(d.spyPct)}`, toneColor(d.sincePct))}
  ${box("Cash", `${d.cashPct.toFixed(0)}%`, usd(d.cash))}
  ${box("Completed trades", `${d.completed} of ${d.completedTarget}`, "needed for the pilot")}
</tr></table></td></tr>`);

  s.push(section("Bought today", d.bought.length
    ? table(["Stock", "Shares", "Price", "Why", ""], d.bought.map((b) => [
      `<b>${esc(b.symbol)}</b>${b.dryRun ? ` <span style="color:${C.faint};">(practice)</span>` : ""}`, esc(b.shares), esc(usd(b.price, 2)), esc(oneSentence(b.why, 140)), link(b.href)]),
      ["left", "right", "right", "left", "left"])
    : grey("Nothing bought")));

  s.push(section("Sold today", d.sold.length
    ? table(["Stock", "Result", "Why it was sold"], d.sold.map((x) => [
      `<b>${esc(x.symbol)}</b>`,
      `<span style="color:${toneColor(x.pnlUsd)};font-weight:700;white-space:nowrap;">${esc(signedUsd(x.pnlUsd))} (${esc(pct(x.pnlPct))})</span>`,
      esc(sellReasonWords(x.reason, d.stopLossPct, d.takeProfitPct))]))
    : grey("Nothing sold")));

  s.push(section("Still open", d.open.length
    ? table(["Stock", "Shares", "Gain or loss", "Sell by"], d.open.map((o) => [
      `<b>${esc(o.symbol)}</b>`, esc(o.shares),
      o.pnlPct === null ? `<span style="color:${C.faint};">no price</span>` : `<span style="color:${toneColor(o.pnlPct)};font-weight:600;">${esc(pct(o.pnlPct))}</span>`,
      esc(o.sellBy ?? "–")]), ["left", "right", "right", "left"])
    : grey("No stocks held right now")));

  const changes = [
    ...d.ruleChanges.map((r) => `Rules changed to version ${r.version}: ${r.summary}`),
    ...d.emails.map((e) => `Email “${e.subject}” from ${e.from}: ${oneSentence(e.action, 160) || "read"}`),
  ];
  s.push(section("Rule changes and emails from Karthik", changes.length
    ? `<ul style="${FONT}font-size:14px;color:${C.ink};margin:0;padding-left:18px;line-height:1.5;">${changes.map((c) => `<li style="margin-bottom:4px;">${esc(c)}</li>`).join("")}</ul>`
    : grey(`No changes. The rules are still on version ${d.rulesVersion}.`)));

  s.push(section("What the system learned", d.learned.length
    ? `<ul style="${FONT}font-size:14px;color:${C.ink};margin:0;padding-left:18px;line-height:1.5;">${d.learned.map((l) => `<li>${esc(learnedLine(l))}</li>`).join("")}</ul>`
    : grey("Nothing changed")));

  const cands = d.candidates.slice(0, 5);
  s.push(section("Tonight's candidates", cands.length
    ? table(["Stock", "Score", "Why it might be bought", ""], cands.map((c) => [
      `<b>${esc(c.symbol)}</b>`, esc(c.score.toFixed(2)),
      `${esc(oneSentence(c.why, 150))}${c.lowTrust ? ` <span style="color:${C.faint};">(needs a second source)</span>` : ""}`, link(c.href)]), ["left", "right", "left", "left"])
    : grey("None yet. New news is read every few minutes while the market is open.")));

  if (isQuiet(d)) {
    s.push(section("A quiet day", `<div style="${FONT}font-size:14px;color:${C.muted};line-height:1.5;">Nothing was bought or sold. The system collected ${d.activity.itemsRead} news items and scored ${d.activity.scored}; the best score was ${d.activity.best === null ? "n/a" : d.activity.best.toFixed(2)} against a bar of ${d.activity.bar.toFixed(2)}.${d.activity.aiDown ? " The AI news reader was unavailable for part of the day, so no new buys were made then; sales kept running." : ""}</div>`));
  }

  s.push(`<tr><td style="padding:24px 14px 22px 14px;">
  ${d.dashboardUrl ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:${C.mint};border-radius:10px;"><a href="${esc(d.dashboardUrl)}" style="${FONT}display:inline-block;padding:11px 18px;font-size:14px;font-weight:700;color:${C.ink};text-decoration:none;">Open the dashboard →</a></td></tr></table>` : ""}
  <div style="${FONT}font-size:12px;color:${C.faint};margin-top:14px;">Paper trading only. Not investment advice.</div>
</td></tr>`);

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(reportSubject(d))}</title></head>
<body style="margin:0;padding:0;background:#efedf5;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#efedf5;"><tr><td align="center" style="padding:12px 4px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;background:#ffffff;border-radius:16px;">
${s.join("\n")}
</table>
</td></tr></table>
</body></html>`;
}

// ---------- plain text fallback ----------

export function reportText(d: ReportData): string {
  const L: string[] = [];
  L.push(`Anchorline pilot, ${d.kind === "closing" ? "end-of-week" : "evening"} update for ${d.dateLabel}`);
  L.push(verdictLine(d));
  L.push(`Covers everything since the last update (${d.sinceLabel} IST).`);
  if (d.dryRun) L.push("Practice mode is on: no orders are being sent to the broker.");
  L.push("");
  L.push(`Portfolio value ${usd(d.equity)} | since start ${pct(d.sincePct)}${d.spyPct === null ? "" : ` (S&P 500 ${pct(d.spyPct)})`} | cash ${d.cashPct.toFixed(0)}% | completed trades ${d.completed} of ${d.completedTarget}`);
  L.push("\nBOUGHT TODAY");
  if (!d.bought.length) L.push("Nothing bought");
  for (const b of d.bought) L.push(`- ${b.symbol}: ${b.shares} shares at ${usd(b.price, 2)}. ${oneSentence(b.why, 140)}${b.href ? `\n  Read: ${b.href}` : ""}`);
  L.push("\nSOLD TODAY");
  if (!d.sold.length) L.push("Nothing sold");
  for (const x of d.sold) L.push(`- ${x.symbol}: ${signedUsd(x.pnlUsd)} (${pct(x.pnlPct)}), ${sellReasonWords(x.reason, d.stopLossPct, d.takeProfitPct)}`);
  L.push("\nSTILL OPEN");
  if (!d.open.length) L.push("No stocks held right now");
  for (const o of d.open) L.push(`- ${o.symbol}: ${o.shares} shares, ${o.pnlPct === null ? "no price" : pct(o.pnlPct)}, sell by ${o.sellBy ?? "–"}`);
  L.push("\nRULE CHANGES AND EMAILS FROM KARTHIK");
  if (!d.ruleChanges.length && !d.emails.length) L.push(`No changes. The rules are still on version ${d.rulesVersion}.`);
  for (const r of d.ruleChanges) L.push(`- Rules changed to version ${r.version}: ${r.summary}`);
  for (const e of d.emails) L.push(`- Email "${e.subject}" from ${e.from}: ${oneSentence(e.action, 160) || "read"}`);
  L.push("\nWHAT THE SYSTEM LEARNED");
  if (!d.learned.length) L.push("Nothing changed");
  for (const l of d.learned) L.push(`- ${learnedLine(l)}`);
  L.push("\nTONIGHT'S CANDIDATES");
  if (!d.candidates.length) L.push("None yet. New news is read every few minutes while the market is open.");
  for (const c of d.candidates.slice(0, 5)) L.push(`- ${c.symbol}, score ${c.score.toFixed(2)}: ${oneSentence(c.why, 150)}${c.href ? `\n  Read: ${c.href}` : ""}`);
  if (isQuiet(d)) L.push(`\nA QUIET DAY\nNothing was bought or sold. ${d.activity.itemsRead} news items collected, ${d.activity.scored} scored, best score ${d.activity.best === null ? "n/a" : d.activity.best.toFixed(2)} against a bar of ${d.activity.bar.toFixed(2)}.`);
  if (d.dashboardUrl) L.push(`\nDashboard: ${d.dashboardUrl}`);
  L.push("\nPaper trading only. Not investment advice.");
  return L.join("\n");
}
