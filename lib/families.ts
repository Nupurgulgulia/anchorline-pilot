/**
 * The 14 client families. The brief says Anchorline manages the savings of 14 families but gives
 * no names, amounts or preferences, so these are ILLUSTRATIVE (fictional) profiles, labelled as such.
 *
 * There is one pooled paper account; the system does not trade separately per family. A family's
 * risk appetite and goals show up in three ways:
 *   1. capital: how much of the $100,000 pilot the family committed (bolder families committed more);
 *   2. exclusions: sectors or low-priced stocks a family will not hold; its slice of such a trade
 *      goes to the families that accept it, so the pool always adds up;
 *   3. loss limit: the loss the family can tolerate; the page flags when it is near or past it.
 * Every trade is split between the eligible families in proportion to their capital, never above
 * what a family has: if eligible families are full, the rest is shared by the others (and flagged).
 */

export type Category = "biotech_pharma" | "defense" | "oil_gas" | "mining" | "alcohol_tobacco_gambling" | "crypto";
export const CATEGORY_LABEL: Record<Category, string> = {
  biotech_pharma: "biotech and pharma", defense: "defence", oil_gas: "oil and gas", mining: "mining",
  alcohol_tobacco_gambling: "alcohol, tobacco and gambling", crypto: "crypto-linked companies",
};

export type Risk = "Very conservative" | "Conservative" | "Moderate" | "Balanced" | "Growth" | "Aggressive";
export interface FamilyProfile {
  id: number; name: string; poc: string; risk: Risk; goal: string; horizon: string;
  capital: number; lossLimitPct: number; excludes: Category[]; minPrice?: number;
}

export const FAMILIES: FamilyProfile[] = [
  { id: 1, name: "Ramanathan family", poc: "Mr S. Ramanathan (retired)", risk: "Conservative", goal: "Steady income for retired parents", horizon: "2–3 years", capital: 4_000, lossLimitPct: 2, excludes: ["biotech_pharma", "crypto"], minPrice: 20 },
  { id: 2, name: "Krishnaswamy family", poc: "Mrs K. Krishnaswamy", risk: "Very conservative", goal: "Protect capital above all", horizon: "1 year", capital: 3_000, lossLimitPct: 1.5, excludes: ["biotech_pharma", "mining", "crypto"], minPrice: 25 },
  { id: 3, name: "Sundaram family", poc: "Mr R. Sundaram", risk: "Balanced", goal: "Children's education fund (2030)", horizon: "5 years", capital: 7_000, lossLimitPct: 4, excludes: ["defense"] },
  { id: 4, name: "Iyer family", poc: "Ms L. Iyer", risk: "Growth", goal: "Long-term wealth creation", horizon: "10+ years", capital: 10_000, lossLimitPct: 6, excludes: [] },
  { id: 5, name: "Natarajan family", poc: "Mr A. Natarajan (founder)", risk: "Aggressive", goal: "Maximise growth; young earners", horizon: "15+ years", capital: 13_000, lossLimitPct: 10, excludes: [] },
  { id: 6, name: "Venkatesan family", poc: "Mr P. Venkatesan", risk: "Moderate", goal: "House purchase in 2028", horizon: "3 years", capital: 6_000, lossLimitPct: 3, excludes: ["biotech_pharma"] },
  { id: 7, name: "Subramaniam family", poc: "Dr M. Subramaniam", risk: "Balanced", goal: "Responsible investing (ESG)", horizon: "7 years", capital: 6_000, lossLimitPct: 5, excludes: ["defense", "oil_gas", "mining", "alcohol_tobacco_gambling"] },
  { id: 8, name: "Palaniappan family", poc: "Mr V. Palaniappan (textiles)", risk: "Aggressive", goal: "Diversify away from the family textile business", horizon: "10 years", capital: 12_000, lossLimitPct: 8, excludes: [] },
  { id: 9, name: "Raghavan family", poc: "Mrs S. Raghavan", risk: "Conservative", goal: "Medical reserve for an elderly parent", horizon: "1–2 years", capital: 3_500, lossLimitPct: 2, excludes: ["biotech_pharma", "crypto"], minPrice: 20 },
  { id: 10, name: "Chettiar family", poc: "Mr N. Chettiar", risk: "Growth", goal: "Family trust for philanthropy", horizon: "20 years", capital: 9_000, lossLimitPct: 6, excludes: ["alcohol_tobacco_gambling"] },
  { id: 11, name: "Gopalakrishnan family", poc: "Mrs U. Gopalakrishnan", risk: "Moderate", goal: "Daughter's wedding (2027)", horizon: "2 years", capital: 5_000, lossLimitPct: 3, excludes: ["crypto"], minPrice: 15 },
  { id: 12, name: "Muthusamy family", poc: "Mr K. Muthusamy (agriculture)", risk: "Balanced", goal: "Retirement corpus for two generations", horizon: "8 years", capital: 6_500, lossLimitPct: 5, excludes: ["mining", "oil_gas"] },
  { id: 13, name: "Arumugam family", poc: "Mr D. Arumugam (NRI, tech)", risk: "Aggressive", goal: "High growth, comfortable with swings", horizon: "15 years", capital: 8_000, lossLimitPct: 12, excludes: [] },
  { id: 14, name: "Balasubramanian family", poc: "Mrs R. Balasubramanian", risk: "Moderate", goal: "Regular income with modest growth", horizon: "4 years", capital: 7_000, lossLimitPct: 3, excludes: ["biotech_pharma", "defense"] },
];

export const PROFILES_NOTE =
  "Illustrative profiles: the brief says Anchorline manages 14 families but gives no names, amounts or preferences, so these families are fictional examples. " +
  "All 14 share one paper account; each trade is split between the families whose preferences allow it, in proportion to the money they committed.";

/** Sector categories from the SEC industry description and company name (null = unknown, never excluded). */
export function categoriesOf(sicDesc: string | null | undefined, name?: string | null): Category[] {
  const t = `${sicDesc ?? ""} ${name ?? ""}`.toLowerCase();
  const c: Category[] = [];
  if (/pharmaceutical|biological product|in vitro|medicinal|biotech|therapeutics/.test(t)) c.push("biotech_pharma");
  if (/guided missile|ordnance|search, detection|defen[cs]e/.test(t)) c.push("defense");
  if (/crude petroleum|petroleum refining|natural gas|oil (and|&) gas|drilling oil|oil royalty/.test(t)) c.push("oil_gas");
  if (/mining|metal ores|gold and silver|ores/.test(t)) c.push("mining");
  if (/malt beverage|distilled|wines|cigarette|tobacco|gambling|casino|betting/.test(t)) c.push("alcohol_tobacco_gambling");
  if (/bitcoin|ethereum|crypto|blockchain|bitmine/.test(t)) c.push("crypto");
  return c;
}

export function whyExcluded(f: FamilyProfile, cats: Category[], price: number): string | null {
  const hit = cats.find((c) => f.excludes.includes(c));
  if (hit) return CATEGORY_LABEL[hit];
  if (f.minPrice && price > 0 && price < f.minPrice) return `priced under $${f.minPrice}`;
  return null;
}

export interface Lot { key: string; symbol: string; cost: number; cats: Category[]; price: number }

/**
 * Split each lot (in buy order) between eligible families by capital, never above a family's capital.
 * Returns fractions per lot (they sum to 1) and which lots had to go partly to non-eligible families.
 */
export function allocate(fams: FamilyProfile[], lots: Lot[], useCapacity: boolean): { frac: Map<string, number[]>; overflow: Set<string> } {
  const used = fams.map(() => 0);
  const frac = new Map<string, number[]>();
  const overflow = new Set<string>();
  const spread = (amount: number, who: number[], out: number[]) => {
    let left = amount;
    for (let pass = 0; pass < 20 && left > 1e-9; pass++) {
      const open = who.filter((i) => !useCapacity || fams[i].capital - used[i] > 1e-9);
      const tot = open.reduce((a, i) => a + fams[i].capital, 0);
      if (!tot) break;
      let given = 0;
      for (const i of open) {
        let x = (left * fams[i].capital) / tot;
        if (useCapacity) x = Math.min(x, fams[i].capital - used[i]);
        out[i] += x; used[i] += useCapacity ? x : 0; given += x;
      }
      left -= given;
    }
    return left;
  };
  for (const lot of lots) {
    const out = fams.map(() => 0);
    const amount = Math.max(lot.cost, 1e-6);
    const eligible = fams.map((f, i) => (whyExcluded(f, lot.cats, lot.price) ? -1 : i)).filter((i) => i >= 0);
    let left = spread(amount, eligible.length ? eligible : fams.map((_, i) => i), out);
    if (left > 1e-9) { overflow.add(lot.key); left = spread(left, fams.map((_, i) => i), out); }
    if (left > 1e-9) fams.forEach((f, i) => { out[i] += (left * f.capital) / fams.reduce((a, g) => a + g.capital, 0); });
    frac.set(lot.key, out.map((x) => x / amount));
  }
  return { frac, overflow };
}

// ---------------- one family's view ----------------

interface TradeRow { [k: string]: unknown }
interface HoldingRow { symbol: string; qty: number; avg: number; price: number; value: number; pnl: number; pnlPct: number; buyDay: string | null; exitBy: string | null; reason: string | null; url: string | null }
export interface SectorInfo { desc: string | null; name: string | null }

export interface FamilyView {
  family: FamilyProfile;
  start: number; value: number; gain: number; gainPct: number;
  cash: number; invested: number; investedPct: number; realised: number; unrealised: number;
  limit: { status: "ok" | "near" | "beyond"; usedPct: number };
  holdings: { symbol: string; shares: number; value: number; pnl: number; pnlPct: number; boughtAt: number; buyDay: string | null; sellBy: string | null; why: string | null; url: string | null; sector: string | null; overflow: boolean }[];
  bought: { date: string; symbol: string; shares: number; price: number; amount: number; why: string; url: string | null; status: string }[];
  sold: { date: string; symbol: string; shares: number; price: number; amount: number; pnl: number; pnlPct: number; why: string }[];
  skipped: { symbol: string; reason: string; outcome: string }[];
  biggestLoss: { symbol: string; amount: number; open: boolean } | null;
}

const n = (v: unknown) => (v === null || v === undefined || v === "" ? 0 : Number(v));
const r2 = (v: number) => Math.round(v * 100) / 100;

/** All 14 families' slices of the pooled portfolio. Pure. */
export function familyViews(
  pool: { holdings: HoldingRow[]; trades: TradeRow[]; sectors: Record<string, SectorInfo> },
  sellReason: (r: string | null) => string,
  fams: FamilyProfile[] = FAMILIES,
): { views: FamilyView[]; overflow: string[] } {
  const catsOf = (sym: string) => categoriesOf(pool.sectors[sym]?.desc, pool.sectors[sym]?.name);
  const filled = pool.trades.filter((t) => n(t.qty_filled) > 0 && t.buy_price !== null && t.buy_price !== undefined)
    .sort((a, b) => String(a.buy_time ?? a.buy_day ?? "").localeCompare(String(b.buy_time ?? b.buy_day ?? "")) || n(a.id) - n(b.id));
  const open = filled.filter((t) => t.status !== "closed");
  const closed = filled.filter((t) => t.status === "closed" && t.sell_price !== null && t.sell_price !== undefined);
  const lot = (t: TradeRow): Lot => ({ key: String(t.id ?? t.symbol), symbol: String(t.symbol), cost: n(t.qty_filled) * n(t.buy_price), cats: catsOf(String(t.symbol)), price: n(t.buy_price) });
  // Open positions use capacity (a family never holds more than its money); closed trades split by eligibility and capital.
  const heldSyms = new Set(pool.holdings.map((h) => h.symbol));
  const openLots = [...open.filter((t) => heldSyms.has(String(t.symbol))).map(lot),
    ...pool.holdings.filter((h) => !open.some((t) => t.symbol === h.symbol)).map((h) => ({ key: `pos:${h.symbol}`, symbol: h.symbol, cost: h.qty * h.avg, cats: catsOf(h.symbol), price: h.avg }))];
  const a1 = allocate(fams, openLots, true);
  const a2 = allocate(fams, closed.map(lot), false);
  const fracOpen = (sym: string) => { const l = openLots.find((x) => x.symbol === sym); return l ? a1.frac.get(l.key)! : fams.map(() => 0); };
  const fracClosed = (t: TradeRow) => a2.frac.get(String(t.id ?? t.symbol)) ?? fams.map(() => 0);

  const views = fams.map((f, i) => {
    const holdings = pool.holdings.map((h) => {
      const s = fracOpen(h.symbol)[i];
      const l = openLots.find((x) => x.symbol === h.symbol);
      return { symbol: h.symbol, shares: r2(h.qty * s), value: h.value * s, pnl: h.pnl * s, pnlPct: h.pnlPct, boughtAt: h.avg, buyDay: h.buyDay, sellBy: h.exitBy,
        why: h.reason, url: h.url, sector: pool.sectors[h.symbol]?.desc ?? null, overflow: !!l && a1.overflow.has(l.key) && !!whyExcluded(f, l.cats, l.price) && s > 0 };
    }).filter((h) => h.shares > 0 || h.value > 0.005);
    const bought = [...open.map((t) => ({ t, s: fracOpen(String(t.symbol))[i] })), ...closed.map((t) => ({ t, s: fracClosed(t)[i] }))]
      .filter((x) => x.s > 0)
      .map(({ t, s }) => ({ date: String(t.buy_day ?? t.trade_date ?? ""), symbol: String(t.symbol), shares: r2(n(t.qty_filled) * s), price: n(t.buy_price),
        amount: n(t.qty_filled) * n(t.buy_price) * s, why: String(t.reason ?? ""), url: (t.news_url as string) ?? null, status: String(t.status) }))
      .sort((a, b) => b.date.localeCompare(a.date));
    const sold = closed.map((t) => ({ t, s: fracClosed(t)[i] })).filter((x) => x.s > 0)
      .map(({ t, s }) => ({ date: String(t.sell_time ?? "").slice(0, 10), symbol: String(t.symbol), shares: r2(n(t.qty_filled) * s), price: n(t.sell_price),
        amount: n(t.qty_filled) * n(t.sell_price) * s, pnl: n(t.pnl_usd) * s, pnlPct: n(t.pnl_pct), why: sellReason((t.sell_reason as string) ?? null) }))
      .sort((a, b) => b.date.localeCompare(a.date));
    const skipped = filled.map((t) => {
      const reason = whyExcluded(f, catsOf(String(t.symbol)), n(t.buy_price));
      const pnl = t.status === "closed" ? n(t.pnl_pct) : (pool.holdings.find((h) => h.symbol === t.symbol)?.pnlPct ?? null);
      return reason ? { symbol: String(t.symbol), reason, outcome: pnl === null ? "–" : `${pnl >= 0 ? "+" : ""}${Number(pnl).toFixed(2)}% for families that held it` } : null;
    }).filter((x): x is { symbol: string; reason: string; outcome: string } => !!x);
    const realised = sold.reduce((a, t) => a + t.pnl, 0);
    const unrealised = holdings.reduce((a, h) => a + h.pnl, 0);
    const invested = holdings.reduce((a, h) => a + h.value, 0);
    const value = f.capital + realised + unrealised;
    const gainPct = (value / f.capital - 1) * 100;
    const usedPct = gainPct < 0 ? (-gainPct / f.lossLimitPct) * 100 : 0;
    const losses = [...sold.filter((t) => t.pnl < 0).map((t) => ({ symbol: t.symbol, amount: t.pnl, open: false })),
      ...holdings.filter((h) => h.pnl < 0).map((h) => ({ symbol: h.symbol, amount: h.pnl, open: true }))].sort((a, b) => a.amount - b.amount);
    return {
      family: f, start: f.capital, value, gain: value - f.capital, gainPct, cash: value - invested, invested,
      investedPct: value ? (invested / value) * 100 : 0, realised, unrealised,
      limit: { status: usedPct >= 100 ? "beyond" : usedPct >= 70 ? "near" : "ok", usedPct } as FamilyView["limit"],
      holdings, bought, sold, skipped, biggestLoss: losses[0] ?? null,
    };
  });
  return { views, overflow: [...a1.overflow].map((k) => openLots.find((l) => l.key === k)?.symbol ?? k) };
}

export const SELL_REASON: Record<string, string> = {
  stop: "stop-loss hit (fell 3%)", target: "take-profit hit (rose 6%)", time: "holding time limit", bad_news: "bad news about the company",
  trim: "trimmed to stay under the per-stock cap", rule_change: "rule change by Karthik", sell_all: "sell-everything instruction",
  system_fault: "system fault", manual: "manual", week_end: "end of the trading week", banned: "stock or sector banned",
};
export const sellReasonText = (r: string | null) => (r ? SELL_REASON[r] ?? r.replace(/_/g, " ") : "–");
