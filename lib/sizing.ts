import type { Rules } from "./rules";

const cents = (x: number) => Math.round(x * 100) / 100;

/**
 * Whole shares, bracket prices. Stop and target are set off the entry limit price, so the
 * stop is always below the base price (Alpaca requires stop <= base - 0.01).
 */
export function planEntry(args: { equity: number; cash: number; pendingBuyNotional: number; price: number; rules: Rules }) {
  const { equity, cash, pendingBuyNotional, price, rules } = args;
  const limit = cents(price * (1 + rules.limit_offset_pct / 100));
  const budgetByPct = (rules.position_pct / 100) * equity;
  const budgetByCash = cash - pendingBuyNotional - (rules.cash_floor_pct / 100) * equity;
  const budget = Math.max(0, Math.min(budgetByPct, budgetByCash));
  const qty = limit > 0 ? Math.floor(budget / limit) : 0;
  const stop = cents(Math.min(limit * (1 - rules.stop_loss_pct / 100), limit - 0.01));
  const target = cents(Math.max(limit * (1 + rules.take_profit_pct / 100), limit + 0.02));
  return { qty, limit, stop, target, notional: cents(qty * limit) };
}

/** Deterministic client order id: a repeated job can never buy the same stock twice on a day. */
export function entryClientId(tradeDate: string, symbol: string): string {
  return `${tradeDate}-${symbol.toUpperCase()}-buy`;
}
export function exitClientId(tradeDate: string, symbol: string, tradeId: number, kind: string): string {
  return `${tradeDate}-${symbol.toUpperCase()}-${kind}-${tradeId}`;
}

/** Shares to sell so a holding falls back to (cap - 1)% of the portfolio. */
export function trimQty(args: { qty: number; price: number; equity: number; rules: Rules }): number {
  const { qty, price, equity, rules } = args;
  if (price <= 0 || equity <= 0) return 0;
  const pct = ((qty * price) / equity) * 100;
  if (pct <= rules.trim_pct) return 0;
  const targetQty = Math.floor((((rules.max_position_pct - 1) / 100) * equity) / price);
  return Math.max(0, qty - Math.max(0, targetQty));
}
