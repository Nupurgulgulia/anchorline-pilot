import { DEFAULT_RULES, validateRules, withPositionCap, type Rules } from "./rules";
import { bareAddress } from "./mailFilter";

/**
 * Pure logic for Karthik's emails. The AI only turns his words into a list of operations
 * on known fields; this code applies them one by one, and every result must pass the same
 * validation (hard floors and invariants) as any other rules version. Anything the floors
 * forbid is refused with a reason. Nothing here can touch keys, accounts or code.
 */

// ---------------- sender authentication ----------------

/**
 * Gmail adds "Authentication-Results: mx.google.com; dkim=pass header.i=@x; spf=pass smtp.mailfrom=...; dmarc=pass header.from=x".
 * Only Google's own header is trusted (a sender can forge others). Passes when DMARC passes, or when
 * DKIM or SPF passes for the sender's own domain.
 */
export function senderAuthenticated(authResults: string[], fromAddress: string): { ok: boolean; why: string } {
  const domain = bareAddress(fromAddress).split("@")[1] ?? "";
  if (!domain) return { ok: false, why: "no sender domain" };
  const google = authResults.map((h) => h.replace(/\s+/g, " ").trim()).filter((h) => /^mx\.google\.com\s*;/i.test(h));
  if (!google.length) return { ok: false, why: "no Authentication-Results from mx.google.com" };
  const h = google[0].toLowerCase();
  const sameDomain = (d: string | undefined) => !!d && (d === domain || d.endsWith("." + domain));
  if (/\bdmarc=pass\b/.test(h)) return { ok: true, why: "dmarc=pass" };
  const dkim = [...h.matchAll(/\bdkim=pass\b[^;]*?header\.(?:i|d)=@?([a-z0-9.-]+)/g)].map((m) => m[1]);
  if (dkim.some(sameDomain)) return { ok: true, why: "dkim=pass for sender domain" };
  const spf = /\bspf=pass\b[^;]*?smtp\.mailfrom=(?:[^@\s;]*@)?([a-z0-9.-]+)/.exec(h);
  if (spf && sameDomain(spf[1])) return { ok: true, why: "spf=pass for sender domain" };
  return { ok: false, why: `not authenticated (${(/\bdmarc=(\w+)/.exec(h)?.[1] ?? "no dmarc")}, ${(/\bdkim=(\w+)/.exec(h)?.[1] ?? "no dkim")}, ${(/\bspf=(\w+)/.exec(h)?.[1] ?? "no spf")})` };
}

// ---------------- operations ----------------

export const EDITABLE_FIELDS = [
  "max_position_pct", "position_pct", "max_open_positions", "cash_floor_pct", "stop_loss_pct", "take_profit_pct",
  "max_hold_days", "normal_exit_day", "min_score", "min_confidence", "min_materiality", "require_two_sources",
  "min_price", "min_adv_usd", "max_news_age_hours", "weekly_buy_target", "max_buys_per_day",
  "buying_paused", "sell_all", "sell_banned_holdings", "banned_symbols", "banned_sectors", "no_trade_dates",
  "report_time_ist", "report_to", "custom_conditions",
] as const;
export type EditableField = (typeof EDITABLE_FIELDS)[number];

export interface Operation { op: "set" | "add" | "remove" | "clear"; field: EditableField; value: string }

export const EMAIL_SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["rule_change", "question", "other"] },
    operations: {
      type: "array",
      items: {
        type: "object",
        properties: {
          op: { type: "string", enum: ["set", "add", "remove", "clear"] },
          field: { type: "string", enum: [...EDITABLE_FIELDS] },
          value: { type: "string" },
        },
        required: ["op", "field", "value"],
      },
    },
    summary: { type: "string" },
    answer: { type: "string" },
  },
  required: ["kind", "operations", "summary", "answer"],
};

const NUMERIC: Partial<Record<EditableField, "int" | "num">> = {
  max_position_pct: "num", position_pct: "num", max_open_positions: "int", cash_floor_pct: "num", stop_loss_pct: "num",
  take_profit_pct: "num", max_hold_days: "int", normal_exit_day: "int", min_score: "num", min_confidence: "num",
  min_materiality: "int", min_price: "num", min_adv_usd: "num", max_news_age_hours: "num", weekly_buy_target: "int", max_buys_per_day: "int",
};
const BOOLEAN: EditableField[] = ["require_two_sources", "buying_paused", "sell_all", "sell_banned_holdings"];

function parseNumber(v: string): number | null {
  const s = v.replace(/[,$%\s]/g, "").toLowerCase();
  const m = /^(-?\d+(?:\.\d+)?)(k|m|million|b|billion)?$/.exec(s);
  if (!m) return null;
  const mult = m[2] === "k" ? 1e3 : m[2] === "m" || m[2] === "million" ? 1e6 : m[2] === "b" || m[2] === "billion" ? 1e9 : 1;
  return Number(m[1]) * mult;
}
function parseBool(v: string): boolean | null {
  const s = v.trim().toLowerCase();
  if (["true", "yes", "on", "1", "pause", "paused", "stop"].includes(s)) return true;
  if (["false", "no", "off", "0", "resume", "resumed", "start"].includes(s)) return false;
  return null;
}

/** Conditions compare equal ignoring case, spacing and trailing punctuation. */
export const normCondition = (t: string) => t.toLowerCase().replace(/\s+/g, " ").replace(/[.!;,\s]+$/, "").trim();

/** "1) no biotech  2) avoid penny stocks" */
export function listConditions(texts: string[]): string {
  return texts.length ? texts.map((t, i) => `${i + 1}) "${t}"`).join("  ") : "none";
}

/**
 * Which single condition an email means. By number ("2", "#2", "condition 2") or by whole words/phrase
 * ("tech" matches "no tech stocks" but not "no biotech"). Zero or several matches -> refused, listing what exists.
 */
export function matchCondition(texts: string[], value: string): number {
  const v = value.trim();
  const existing = `Conditions in force: ${listConditions(texts)}.`;
  if (!v) throw new Error(`say which condition to remove (by its number or its words). ${existing}`);
  if (isOverBroad(v)) throw new Error(`"${v}" is too broad to say which condition is meant, so nothing was removed. To remove every condition, say "remove all conditions"; to remove one, give its number. ${existing}`);
  const num = /^(?:condition\s*|no\.?\s*|#)?(\d{1,2})$/i.exec(v);
  if (num) {
    const i = Number(num[1]) - 1;
    if (i < 0 || i >= texts.length) throw new Error(`there is no condition ${num[1]}. ${existing}`);
    return i;
  }
  const exact = texts.findIndex((t) => normCondition(t) === normCondition(v));
  if (exact >= 0) return exact;
  const escaped = normCondition(v).replace(/[.*+?^${}()|[\]\\]/g, (ch) => "\\" + ch);
  const phrase = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i");
  const hits = texts.map((t, i) => (phrase.test(t) ? i : -1)).filter((i) => i >= 0);
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new Error(`no condition matches "${v}", so nothing was removed. ${existing}`);
  throw new Error(`"${v}" matches ${hits.length} conditions, so nothing was removed; say which one by number. ${existing}`);
}

/** Values that name no particular condition ("all", "everything", "it", "the condition", one or two letters, punctuation). */
export function isOverBroad(value: string): boolean {
  const t = normCondition(value).replace(/["'`]/g, "").trim();
  if (/^\d{1,2}$/.test(t) || /^(condition\s*|no\.?\s*|#)\d{1,2}$/.test(t)) return false;
  if (t.replace(/[^a-z0-9]/g, "").length < 3) return true;
  return /^(all|any|every|everything|anything|it|them|that|this|those|these|the|a|an)?\s*(of\s+)?(the\s+)?(conditions?|rules?|restrictions?|all|everything|anything|it|them|that|this)?$/.test(t);
}

/** Confidence in an email: "1%" is 0.01, "75%" is 0.75, "75" is 0.75, "0.75" is 0.75. A "%" always means percent. */
export function parseConfidence(value: string): number | null {
  const n = parseNumber(value);
  if (n === null || !Number.isFinite(n)) return null;
  if (/%/.test(value) || n > 1) return Math.round((n / 100) * 10000) / 10000;
  return n;
}

/** Highest entry bar email may set (the rules schema maximum). */
export const MIN_SCORE_MAX = 2;

/**
 * "Be more careful", "more conservative", "play it safe"... are not checkable conditions. Left as free text they made the
 * AI doubt every buy and silently froze trading. They map to a concrete rule instead.
 */
export function isVagueCaution(text: string): boolean {
  const t = normCondition(text);
  if (t.split(" ").length > 8) return false;
  return /\b(careful|carefully|conservative|conservatively|cautious|cautiously|safer|play it safe|less risk|less risky|reduce risk|lower risk)\b/.test(t)
    && !/\b(no|avoid|exclude|except|under|over|above|below|sector|stocks? in|biotech|crypto|mining|oil|defen[cs]e)\b/.test(t);
}

/** The concrete version of "be more careful": entry bar +0.1 (capped) and a second agreeing source for every buy. */
export function cautionRules(r: Rules): Rules {
  return { ...r, min_score: Math.round(Math.min(r.min_score + 0.1, MIN_SCORE_MAX) * 100) / 100, require_two_sources: true };
}

export interface ApplyResult { rules: Rules; changes: string[]; refused: string[] }

/** Apply operations one at a time; each must leave the rules valid, otherwise it is refused and undone. */
export function applyOperations(current: Rules, ops: Operation[], ctx: { now: Date; emailId: number | null; summary: string }): ApplyResult {
  let rules: Rules = structuredClone(current);
  const changes: string[] = [];
  const refused: string[] = [];
  for (const o of ops) {
    const label = `${o.op} ${o.field.replace(/_/g, " ")}${o.value ? ` to ${o.value}` : ""}`;
    if (!(EDITABLE_FIELDS as readonly string[]).includes(o.field)) { refused.push(`${label}: not something email can change`); continue; }
    let next: Rules;
    if (o.field === "custom_conditions" && o.op === "add" && isVagueCaution(o.value)) {
      const v = validateRules(cautionRules(rules));
      if (!v.ok) { refused.push(`"${o.value.trim()}": refused, it would break a hard limit (${v.problems.join("; ")})`); continue; }
      changes.push(`"${o.value.trim()}" was applied as a concrete rule: the entry score bar went from ${rules.min_score.toFixed(2)} to ${v.rules.min_score.toFixed(2)}` +
        `${v.rules.min_score === rules.min_score ? " (already at its maximum)" : ""}, and every buy now needs a second news source to agree. It was not stored as a free-text condition.`);
      rules = v.rules;
      continue;
    }
    try {
      next = applyOne(rules, o, ctx);
    } catch (e) {
      refused.push(`${label}: ${(e as Error).message}`);
      continue;
    }
    const v = validateRules(next);
    if (!v.ok) { refused.push(`${label}: refused, it would break a hard limit (${v.problems.join("; ")})`); continue; }
    if (JSON.stringify(v.rules) === JSON.stringify(rules)) { changes.push(`${label}: already in force`); continue; }
    changes.push(describe(o, rules, v.rules));
    rules = v.rules;
  }
  return { rules, changes, refused };
}

function applyOne(r: Rules, o: Operation, ctx: { now: Date; emailId: number | null; summary: string }): Rules {
  const f = o.field;
  const kind = NUMERIC[f];
  if (kind) {
    if (o.op !== "set") throw new Error("numbers can only be set");
    const n = parseNumber(o.value);
    if (n === null || !Number.isFinite(n)) throw new Error(`"${o.value}" is not a number`);
    if (f === "min_confidence") return { ...r, min_confidence: parseConfidence(o.value)! };
    const val = kind === "int" ? Math.round(n) : n;
    if (f === "max_position_pct") {
      if (val < 1.5 || val > 20) throw new Error(`the per-stock cap must be at least 1.5% and at most 20% of the portfolio, so ${fmtPct(val)} was not applied. The cap stays at ${fmtPct(r.max_position_pct)}`);
      return withPositionCap(r, val);
    }
    if (f === "max_hold_days") return { ...r, max_hold_days: val, normal_exit_day: Math.min(r.normal_exit_day, val) };
    if (f === "position_pct" && val > DEFAULT_RULES.position_pct) throw new Error(`position size above ${DEFAULT_RULES.position_pct}% is not allowed`);
    return { ...r, [f]: val } as Rules;
  }
  if (BOOLEAN.includes(f)) {
    const b = o.op === "clear" ? false : parseBool(o.value);
    if (b === null) throw new Error(`"${o.value}" is not yes/no`);
    if (f === "buying_paused") return { ...r, buying_paused: b, pause_reason: b ? ctx.summary.slice(0, 200) || "Karthik asked to stop buying" : null };
    if (f === "sell_all" && b && r.sell_all_requested_at) return r;              // already requested: never re-armed with a new time
    if (f === "sell_all") return b ? { ...r, sell_all_requested_at: ctx.now.toISOString(), buying_paused: true, pause_reason: "sell everything requested by Karthik" }
                                   : { ...r, sell_all_requested_at: null };
    return { ...r, [f]: b } as Rules;
  }
  if (f === "report_time_ist") {
    const m = /^(\d{1,2})[:.](\d{2})\s*(am|pm)?$/i.exec(o.value.trim());
    if (!m) throw new Error(`"${o.value}" is not a time like 19:30`);
    let h = Number(m[1]); const min = Number(m[2]);
    if (m[3]?.toLowerCase() === "pm" && h < 12) h += 12;
    if (m[3]?.toLowerCase() === "am" && h === 12) h = 0;
    if (h > 23 || min > 59) throw new Error(`"${o.value}" is not a valid time`);
    return { ...r, report_time_ist: `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}` };
  }
  if (f === "custom_conditions") {
    if (o.op === "clear") return { ...r, custom_conditions: [] };
    if (o.op === "remove") {
      const idx = matchCondition(r.custom_conditions.map((c) => c.text), o.value);
      return { ...r, custom_conditions: r.custom_conditions.filter((_, i) => i !== idx) };
    }
    const text = o.value.trim().slice(0, 500);
    if (!text) throw new Error("empty condition");
    if (r.custom_conditions.some((c) => normCondition(c.text) === normCondition(text))) return r;   // stored once
    return { ...r, custom_conditions: [...r.custom_conditions, { text, added_at: ctx.now.toISOString(), email_id: ctx.emailId }] };
  }
  // list fields
  const norm = (v: string) => {
    const s = v.trim();
    if (f === "banned_symbols") { if (!/^[A-Za-z.]{1,8}$/.test(s)) throw new Error(`"${v}" is not a stock symbol`); return s.toUpperCase(); }
    if (f === "no_trade_dates") { if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`"${v}" is not a date like 2026-12-17`); return s; }
    if (f === "report_to") { if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) throw new Error(`"${v}" is not an email address`); return s.toLowerCase(); }
    return s.toLowerCase();                                              // banned_sectors
  };
  const list = r[f as "banned_symbols" | "banned_sectors" | "no_trade_dates" | "report_to"];
  if (o.op === "clear") return { ...r, [f]: [] } as Rules;
  const items = o.value.split(/[,;]+/).map((x) => x.trim()).filter(Boolean).map(norm);
  if (!items.length) throw new Error("nothing given");
  if (o.op === "remove") return { ...r, [f]: list.filter((x) => !items.includes(x)) } as Rules;
  if (o.op === "set") return { ...r, [f]: [...new Set(items)] } as Rules;
  return { ...r, [f]: [...new Set([...list, ...items])] } as Rules;
}

/** 5 -> "5%", 2.5 -> "2.5%" (never "5%%"). */
function fmtPct(n: number): string { return `${Math.round(n * 100) / 100}%`; }

function describe(o: Operation, before?: Rules, after?: Rules): string {
  switch (o.field) {
    case "max_position_pct": {
      const cap = after?.max_position_pct ?? parseNumber(o.value) ?? 0;
      return `per-stock cap set to ${fmtPct(cap)} (new buys at most ${fmtPct(cap - 1)}; holdings above ${fmtPct(cap - 0.5)} are trimmed back)`;
    }
    case "max_hold_days": {
      const clamped = before && after && after.normal_exit_day !== before.normal_exit_day;
      return `hold at most ${after?.max_hold_days} trading days (buy day = day 1)${clamped ? `. The day a losing stock is sold also moved, from day ${before!.normal_exit_day} to day ${after!.normal_exit_day}, because it cannot be later than the maximum hold` : ""}`;
    }
    case "min_confidence": return `minimum AI confidence set to ${Math.round((after?.min_confidence ?? 0) * 100)}%`;
    case "buying_paused": return parseBool(o.value) ? "new buying paused (exits and stop-losses continue)" : "buying resumed";
    case "sell_all": return parseBool(o.value) ? "sell everything: all positions will be sold at the next trading window, then buying stays paused" : "sell-everything request cancelled";
    case "banned_sectors": return `${o.op} banned sector(s): ${o.value}`;
    case "banned_symbols": return `${o.op} banned stock(s): ${o.value}`;
    case "custom_conditions": {
      if (o.op === "add") return `new condition: "${o.value.trim()}". From now on the AI checks it before every buy, and any buy it thinks might break it (or is unsure about) is not made, so this condition can block buys`;
      const gone = (before?.custom_conditions ?? []).filter((c) => !(after?.custom_conditions ?? []).some((x) => x.text === c.text)).map((c) => `"${c.text}"`);
      return o.op === "clear" ? `all conditions removed (${gone.join(", ") || "none"})` : `condition removed: ${gone.join(", ")}`;
    }
    default: return `${o.field.replace(/_/g, " ")} ${o.op === "set" ? "set to" : o.op} ${o.value}`.trim();
  }
}

/**
 * When a change takes effect, for the confirmation reply. Email is read every 15 minutes and rules apply at the next
 * 5-minute run, so up to about 20 minutes after sending. Sell everything also waits for the market: it runs in the next
 * trading window (from 15 minutes after the US open, 9:45 am New York).
 */
export function effectNote(before: Rules, after: Rules): string {
  const lines = ["These changes apply from the next scheduled run: up to about 20 minutes after you sent the email."];
  if (after.sell_all_requested_at && !before.sell_all_requested_at) {
    lines.push("Sell everything waits for the market: if the US market is open, it runs within about 20 minutes; otherwise at the next market open, from 9:45 am New York time (8:15 pm IST in December).");
  }
  return lines.join(" ");
}

/** A rule-changing email older than this is not acted on (a replayed or resent old email must not re-apply an old instruction). */
export const MAX_INSTRUCTION_AGE_HOURS = 24;
export function isStaleInstruction(sent: Date, now: Date): boolean {
  return now.getTime() - sent.getTime() > MAX_INSTRUCTION_AGE_HOURS * 3600_000;
}

/** Replies and forwards carry an earlier email's subject: it is context, not a new instruction, so the AI does not see it. */
export function subjectForAi(subject: string): string {
  return /^\s*(re|fwd?|aw|sv)\s*(\[\d+\])?\s*:/i.test(subject) ? "(reply or forward; the subject is from an earlier email and is not an instruction)" : subject;
}
