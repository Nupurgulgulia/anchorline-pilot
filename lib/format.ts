import { dayStr } from "./time";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-17", a driver Date or a timestamp -> "17 Dec". Anything unreadable -> "–". */
export function dayLabel(v: unknown): string {
  const s = dayStr(v);
  if (!s) return "–";
  const [, m, d] = s.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

export interface ClosedLike { symbol: unknown; pnl_pct: unknown; excess_pct: unknown; reason: unknown }

/**
 * Best and worst completed trade, ranked by result against the S&P 500. Both lines carry the same two figures in the
 * same unit: the stock's own return (%) and its result against the S&P 500 over the same time (percentage points).
 */
export function bestWorst(closed: ClosedLike[]) {
  const ranked = closed.filter((t) => t.excess_pct !== null && t.excess_pct !== undefined && Number.isFinite(Number(t.excess_pct)))
    .sort((a, b) => Number(b.excess_pct) - Number(a.excess_pct));
  const row = (label: "Best" | "Worst", t: ClosedLike) => ({
    label, symbol: String(t.symbol), returnPct: Number(t.pnl_pct), vsSpyPts: Number(t.excess_pct), why: String(t.reason ?? ""),
  });
  if (!ranked.length) return [];
  const out = [row("Best", ranked[0])];
  if (ranked.length > 1) out.push(row("Worst", ranked[ranked.length - 1]));
  return out;
}
