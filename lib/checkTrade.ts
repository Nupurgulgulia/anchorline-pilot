import type { Rules } from "./rules";

/** Everything checkTrade needs, gathered by the caller. Pure function: no I/O, easy to attack in tests. */
export interface TradeContext {
  rules: Rules;
  now: Date;
  symbol: string;
  // the signal
  score: number;
  triggerTrust: number;
  secondSourceAgrees: boolean;      // a distinct, non-muted source also positive on this stock
  newsUrlOk: boolean;               // public link checked
  newsId: number | null;
  // the stock
  assetTradable: boolean;
  assetIsUsEquity: boolean;
  price: number;                    // latest trade
  priceAtNews: number | null;       // reference price when the news came out
  advUsd: number | null;            // average daily traded value (SIP, 20 sessions)
  sector: string | null;            // SEC SIC description
  // the portfolio (cash, never buying power)
  equity: number;
  cash: number;
  pendingBuyNotional: number;       // open buy orders not yet filled
  heldSymbols: string[];
  pendingBuySymbols: string[];
  openPositions: number;            // positions + pending buys
  orderNotional: number;            // this order: qty * limit price
  // day state
  buysToday: number;
  buyCapToday: number;
  sessionDate: string;              // ET trading date
  entryWindowOpen: boolean;         // after open + entry offset and before buy cutoff
  dailyChangePct: number;           // (equity - last_equity) / last_equity * 100
  aiHealthy: boolean;               // Gemini answered this run
  stateCertain: boolean;            // reconciliation with Alpaca succeeded this run, nothing unresolved
  customConditionsClear: boolean;   // Karthik's free-text conditions checked and passed (true if none)
}

export interface CheckResult { ok: boolean; reasons: string[]; }

export function checkTrade(c: TradeContext): CheckResult {
  const r = c.rules;
  const reasons: string[] = [];
  const no = (s: string) => reasons.push(s);

  // fail-safe preconditions
  if (!c.stateCertain) no("system state uncertain (reconciliation failed or unresolved order)");
  if (!c.aiHealthy) no("AI unavailable this run: no new buys");
  if (!c.entryWindowOpen) no("outside entry window");
  if (r.buying_paused) no(`buying paused${r.pause_reason ? `: ${r.pause_reason}` : ""}`);
  if (r.sell_all_requested_at) no("sell-everything in force");
  if (r.no_trade_dates.includes(c.sessionDate)) no(`no trading on ${c.sessionDate} (Karthik)`);
  if (!c.customConditionsClear) no("a custom condition from Karthik blocks or is in doubt");
  if (c.dailyChangePct <= -r.daily_brake_pct) no(`safety brake: portfolio ${c.dailyChangePct.toFixed(2)}% today`);
  if (c.buysToday >= c.buyCapToday) no(`daily buy limit reached (${c.buysToday}/${c.buyCapToday})`);

  // the news
  if (c.newsId == null) no("no stored news item");
  if (!c.newsUrlOk) no("news link does not open");
  if (!(c.score >= r.min_score)) no(`score ${c.score.toFixed(3)} below ${r.min_score}`);
  if (c.triggerTrust < r.trust_muted) no("source muted");
  else if ((c.triggerTrust < r.trust_alone || r.require_two_sources) && !c.secondSourceAgrees) no("needs a second source to agree");

  // the stock
  const sym = c.symbol.toUpperCase();
  if (!/^[A-Z][A-Z.]{0,5}$/.test(sym)) no("not a plain US stock symbol");
  if (!c.assetIsUsEquity) no("not a US equity");
  if (!c.assetTradable) no("not tradable");
  if (!(c.price > r.min_price)) no(`price ${c.price} not above $${r.min_price}`);
  if (c.advUsd == null) no("average traded value unknown");
  else if (!(c.advUsd > r.min_adv_usd)) no(`average traded value $${Math.round(c.advUsd / 1e6)}M below $${r.min_adv_usd / 1e6}M`);
  if (c.priceAtNews == null) no("price at news time unknown");
  else if (Math.abs(c.price / c.priceAtNews - 1) * 100 > r.max_chase_pct) no(`price already moved ${((c.price / c.priceAtNews - 1) * 100).toFixed(1)}% since the news`);
  if (r.banned_symbols.map((s) => s.toUpperCase()).includes(sym)) no(`${sym} banned by Karthik`);
  const sector = (c.sector ?? "").toLowerCase();
  const bannedSector = r.banned_sectors.find((b) => sector.includes(b.toLowerCase()));
  if (bannedSector) no(`sector "${bannedSector}" banned by Karthik`);
  if (r.banned_sectors.length > 0 && !c.sector) no("sector unknown while a sector ban is active");

  // the portfolio
  if (c.heldSymbols.includes(sym) || c.pendingBuySymbols.includes(sym)) no("already held or being bought");
  if (c.openPositions >= r.max_open_positions) no(`open positions ${c.openPositions} at limit ${r.max_open_positions}`);
  if (!(c.equity > 0)) no("equity unknown");
  const positionPct = (c.orderNotional / c.equity) * 100;
  if (positionPct > r.position_pct + 0.05) no(`order is ${positionPct.toFixed(2)}% of portfolio, above ${r.position_pct}%`);
  if (positionPct > r.max_position_pct - 1 + 0.05) no(`order would exceed the ${r.max_position_pct}% cap buffer`);
  const cashAfter = c.cash - c.pendingBuyNotional - c.orderNotional;
  if (cashAfter < (r.cash_floor_pct / 100) * c.equity) no(`cash after order $${Math.round(cashAfter)} below ${r.cash_floor_pct}% floor`);
  if (!(c.orderNotional > 0)) no("order size zero");

  return { ok: reasons.length === 0, reasons };
}
