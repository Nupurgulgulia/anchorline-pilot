/**
 * The 14 client families. The brief does not name them or give their amounts, so by default
 * each owns an equal 1/14 share of the one pooled paper portfolio (assumption, labelled on the page).
 * FAMILY_SHARES can override names and weights without a code change, e.g.
 *   "Iyer:2, Menon:1, Raman:1, ..."   (weights are relative; shares = weight / total)
 * Every family figure is the pooled figure times the family's share: the families never trade separately.
 */
export const FAMILY_COUNT = 14;

export interface Family { id: number; name: string; weight: number; share: number }

export function parseFamilies(setting: string | undefined, count = FAMILY_COUNT): { families: Family[]; assumption: string } {
  const parts = (setting ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  const parsed = parts.map((p, i) => {
    const m = /^(.*?)(?::\s*(\d+(?:\.\d+)?))?$/.exec(p)!;
    const name = m[1].trim().slice(0, 40) || `Family ${i + 1}`;
    const w = m[2] === undefined ? 1 : Number(m[2]);
    return { name, weight: Number.isFinite(w) && w > 0 ? w : 1 };
  });
  const valid = parsed.length === count;
  const list = valid ? parsed : Array.from({ length: count }, (_, i) => ({ name: `Family ${i + 1}`, weight: 1 }));
  const total = list.reduce((a, f) => a + f.weight, 0);
  const families = list.map((f, i) => ({ id: i + 1, name: f.name, weight: f.weight, share: f.weight / total }));
  const equal = families.every((f) => Math.abs(f.share - 1 / count) < 1e-9);
  const assumption = equal
    ? `Assumption: the brief does not give each family's amount, so each of the ${count} families owns an equal 1/${count} share of the pooled portfolio.`
    : `Family shares are set by the FAMILY_SHARES setting (weights relative to each other).`;
  return { families, assumption };
}

interface TradeRow { [k: string]: unknown }
interface HoldingRow { symbol: string; qty: number; avg: number; price: number; value: number; pnl: number; pnlPct: number; buyDay: string | null; exitBy: string | null; reason: string | null; url: string | null }

export interface FamilyView {
  family: Family;
  start: number; value: number; gain: number; gainPct: number;
  cash: number; invested: number; investedPct: number;
  realised: number; unrealised: number;
  holdings: { symbol: string; shares: number; value: number; pnl: number; pnlPct: number; boughtAt: number; buyDay: string | null; sellBy: string | null; why: string | null; url: string | null }[];
  bought: { date: string; symbol: string; shares: number; price: number; amount: number; why: string; url: string | null; status: string }[];
  sold: { date: string; symbol: string; shares: number; price: number; amount: number; pnl: number; pnlPct: number; why: string }[];
  biggestLoss: { symbol: string; amount: number; open: boolean } | null;
}

const n = (v: unknown) => (v === null || v === undefined || v === "" ? 0 : Number(v));
const r2 = (v: number) => Math.round(v * 100) / 100;

/** One family's slice of the pooled portfolio. Pure: takes the pooled numbers, returns the family's. */
export function familyView(
  f: Family,
  pool: { equity: number; cash: number; startEquity: number; holdings: HoldingRow[]; trades: TradeRow[] },
  sellReason: (r: string | null) => string,
): FamilyView {
  const s = f.share;
  const start = pool.startEquity * s;
  const value = pool.equity * s;
  const cash = pool.cash * s;
  const holdings = pool.holdings.map((h) => ({
    symbol: h.symbol, shares: r2(h.qty * s), value: h.value * s, pnl: h.pnl * s, pnlPct: h.pnlPct, boughtAt: h.avg,
    buyDay: h.buyDay, sellBy: h.exitBy, why: h.reason, url: h.url,
  }));
  const invested = holdings.reduce((a, h) => a + h.value, 0);
  const filled = pool.trades.filter((t) => n(t.qty_filled) > 0 && t.buy_price !== null && t.buy_price !== undefined);
  const bought = filled.map((t) => ({
    date: String(t.buy_day ?? t.trade_date ?? ""), symbol: String(t.symbol), shares: r2(n(t.qty_filled) * s), price: n(t.buy_price),
    amount: n(t.qty_filled) * n(t.buy_price) * s, why: String(t.reason ?? ""), url: (t.news_url as string) ?? null, status: String(t.status),
  })).sort((a, b) => b.date.localeCompare(a.date));
  const closed = filled.filter((t) => t.status === "closed" && t.sell_price !== null && t.sell_price !== undefined);
  const sold = closed.map((t) => ({
    date: String(t.sell_time ?? "").slice(0, 10), symbol: String(t.symbol), shares: r2(n(t.qty_filled) * s), price: n(t.sell_price),
    amount: n(t.qty_filled) * n(t.sell_price) * s, pnl: n(t.pnl_usd) * s, pnlPct: n(t.pnl_pct), why: sellReason((t.sell_reason as string) ?? null),
  })).sort((a, b) => b.date.localeCompare(a.date));
  const realised = sold.reduce((a, t) => a + t.pnl, 0);
  const unrealised = holdings.reduce((a, h) => a + h.pnl, 0);
  const losses = [
    ...sold.filter((t) => t.pnl < 0).map((t) => ({ symbol: t.symbol, amount: t.pnl, open: false })),
    ...holdings.filter((h) => h.pnl < 0).map((h) => ({ symbol: h.symbol, amount: h.pnl, open: true })),
  ].sort((a, b) => a.amount - b.amount);
  return {
    family: f, start, value, gain: value - start, gainPct: start ? (value / start - 1) * 100 : 0,
    cash, invested, investedPct: value ? (invested / value) * 100 : 0, realised, unrealised,
    holdings, bought, sold, biggestLoss: losses[0] ?? null,
  };
}

export const SELL_REASON: Record<string, string> = {
  stop: "stop-loss hit (fell 3%)", target: "take-profit hit (rose 6%)", time: "holding time limit", bad_news: "bad news about the company",
  trim: "trimmed to stay under the per-stock cap", rule_change: "rule change by Karthik", sell_all: "sell-everything instruction",
  system_fault: "system fault", manual: "manual", week_end: "end of the trading week", banned: "stock or sector banned",
};
export const sellReasonText = (r: string | null) => (r ? SELL_REASON[r] ?? r.replace(/_/g, " ") : "–");
