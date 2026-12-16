import type { Rules } from "./rules";

export const EVENT_TYPES = [
  "earnings", "takeover", "regulator_decision", "contract", "buyback_dividend",
  "analyst_action", "product", "management_change", "other",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** What the AI returns for one (article, stock) pair. Data only; code decides everything. */
export interface AiReading {
  symbol: string;
  event_type: EventType;
  direction: "positive" | "negative" | "neutral";
  materiality: number;        // 1..5
  is_new: boolean;
  conf_named: boolean;        // a) stock named explicitly
  conf_happened: boolean;     // b) event happened or formally announced
  conf_number: boolean;       // c) concrete number given
  conf_main: boolean;         // d) company is the main subject
  quote: string;
  reason: string;
}

export function confidenceOf(r: Pick<AiReading, "conf_named" | "conf_happened" | "conf_number" | "conf_main">): number {
  return 0.25 * [r.conf_named, r.conf_happened, r.conf_number, r.conf_main].filter(Boolean).length;
}

export function scoreOf(materiality: number, confidence: number, trust: number, eventMult: number): number {
  return (materiality / 5) * confidence * trust * eventMult;
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c",
  ndash: "\u2013", mdash: "\u2014", hellip: "...", shy: "", zwj: "", zwnj: "", bull: "\u2022", middot: "\u00b7", reg: "\u00ae", trade: "\u2122", copy: "\u00a9",
};

/** HTML entities to characters: named (&rsquo;), decimal (&#8217;) and hex (&#x2019;). SEC filings often keep hex ones. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return NAMED_ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * Normalise text for the quote check. Only formatting is evened out: HTML tags and entities, case, spaces and line
 * breaks, quote-mark style, dash style, invisible characters and table separators. The words must still match exactly.
 */
export function normaliseText(s: string): string {
  return decodeEntities(s.replace(/<[^>]+>/g, " "))
    .replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, "")                     // soft hyphen, zero-width characters
    .replace(/[|\u2500-\u257f\u00a6]/g, " ")                                // table separators and box-drawing characters
    .replace(/[‘’‚‛′‵`´"“”„‟″‶«»‹›＂＇]/g, "'")                            // every quote-mark style -> one
    .replace(/[‐‑‒–—―−﹘﹣－]/g, "-")                                       // every dash style -> hyphen
    .replace(/…/g, "...")
    .replace(/\s+/g, " ").trim().toLowerCase();
}

/** The AI's quote must appear verbatim (after normalisation) in the article; at least 12 characters. */
export function quoteFound(quote: string, articleText: string): boolean {
  const qn = normaliseText(quote).replace(/^["']|["']$/g, "").trim();
  if (qn.length < 12) return false;
  return normaliseText(articleText).includes(qn);
}

export interface EntryEvaluation { pass: boolean; score: number; confidence: number; reasons: string[]; }

/** The rubric's entry bar. Every failed condition is reported, not just the first. */
export function evaluateEntry(args: {
  reading: AiReading; articleText: string; trust: number; eventMult: number; rules: Rules;
}): EntryEvaluation {
  const { reading: r, articleText, trust, eventMult, rules } = args;
  const confidence = confidenceOf(r);
  const score = scoreOf(r.materiality, confidence, trust, eventMult);
  const reasons: string[] = [];
  if (!quoteFound(r.quote, articleText)) reasons.push("quote not found in article");
  if (r.direction !== "positive") reasons.push(`direction ${r.direction}`);
  if (!r.is_new) reasons.push("not new");
  if (!(r.materiality >= rules.min_materiality)) reasons.push(`materiality ${r.materiality} < ${rules.min_materiality}`);
  if (!(confidence >= rules.min_confidence)) reasons.push(`confidence ${confidence.toFixed(2)} < ${rules.min_confidence}`);
  if (!(score >= rules.min_score)) reasons.push(`score ${score.toFixed(3)} < ${rules.min_score}`);
  if (trust < rules.trust_muted) reasons.push(`source trust ${trust.toFixed(2)} is muted (< ${rules.trust_muted})`);
  return { pass: reasons.length === 0, score, confidence, reasons };
}

/** Bad news on a held stock triggers an exit (quote must still check out). */
export function isExitSignal(r: AiReading, articleText: string, rules: Rules): boolean {
  return r.direction === "negative" && r.is_new && r.materiality >= rules.bad_news_exit_materiality
    && confidenceOf(r) >= rules.min_confidence && quoteFound(r.quote, articleText);
}
