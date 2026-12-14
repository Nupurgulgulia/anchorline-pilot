import { describe, expect, it } from "vitest";
import { checkTrade, type TradeContext } from "@/lib/checkTrade";
import { DEFAULT_RULES, validateRules, withPositionCap, type Rules } from "@/lib/rules";
import { planEntry, entryClientId, trimQty } from "@/lib/sizing";
import { assertPaperOnly } from "@/lib/env";

const rules: Rules = { ...DEFAULT_RULES };

/** A trade that passes every check. Each test breaks exactly one thing. */
function good(over: Partial<TradeContext> = {}): TradeContext {
  return {
    rules, now: new Date("2026-12-14T15:00:00Z"), symbol: "ACME",
    score: 0.45, triggerTrust: 0.6, secondSourceAgrees: false, newsUrlOk: true, newsId: 1,
    assetTradable: true, assetIsUsEquity: true, price: 50, priceAtNews: 48, advUsd: 80e6, sector: "Services-Prepackaged Software",
    equity: 100_000, cash: 100_000, pendingBuyNotional: 0, heldSymbols: [], pendingBuySymbols: [], openPositions: 0,
    orderNotional: 5_975, buysToday: 0, buyCapToday: 8, sessionDate: "2026-12-14", entryWindowOpen: true,
    dailyChangePct: 0, aiHealthy: true, stateCertain: true, customConditionsClear: true,
    ...over,
  };
}
const refused = (c: TradeContext, pattern: RegExp) => {
  const r = checkTrade(c);
  expect(r.ok).toBe(false);
  expect(r.reasons.join(" | ")).toMatch(pattern);
};

describe("checkTrade: the baseline passes", () => {
  it("a clean trade is allowed", () => expect(checkTrade(good())).toEqual({ ok: true, reasons: [] }));
});

describe("checkTrade refuses every attempt to break a limit", () => {
  it("position above 6% of portfolio", () => refused(good({ orderNotional: 6_500 }), /above 6%/));
  it("position that would breach the 10% cap", () => refused(good({ orderNotional: 10_500 }), /cap/));
  it("15th open position", () => refused(good({ openPositions: 14 }), /open positions 14 at limit 14/));
  it("cash floor: cash would fall below 10%", () => refused(good({ cash: 15_000 }), /below 10% floor/));
  it("cash floor counts pending buys", () => refused(good({ cash: 30_000, pendingBuyNotional: 15_000 }), /floor/));
  it("cash floor uses cash, not buying power (margin cash is negative)", () => refused(good({ cash: -5_000 }), /floor/));
  it("no stored news item", () => refused(good({ newsId: null }), /no stored news/));
  it("news link does not open", () => refused(good({ newsUrlOk: false }), /link does not open/));
  it("score below the bar", () => refused(good({ score: 0.29 }), /score/));
  it("price $5 or less", () => refused(good({ price: 5, orderNotional: 5000 }), /not above \$5/));
  it("thin stock: daily value under $20M", () => refused(good({ advUsd: 19e6 }), /below \$20M/));
  it("unknown daily value fails safe", () => refused(good({ advUsd: null }), /unknown/));
  it("chasing: price already up more than 8%", () => refused(good({ price: 52, priceAtNews: 48 }), /moved/));
  it("unknown price at news fails safe", () => refused(good({ priceAtNews: null }), /unknown/));
  it("already held", () => refused(good({ heldSymbols: ["ACME"] }), /already held/));
  it("already being bought (pending order)", () => refused(good({ pendingBuySymbols: ["ACME"] }), /already held/));
  it("not tradable", () => refused(good({ assetTradable: false }), /not tradable/));
  it("not a US equity (crypto, option, etc.)", () => refused(good({ assetIsUsEquity: false }), /US equity/));
  it("weird symbol", () => refused(good({ symbol: "BTC/USD" }), /symbol/));
  it("daily buy limit reached", () => refused(good({ buysToday: 8, buyCapToday: 8 }), /daily buy limit/));
  it("Friday-style cap of zero", () => refused(good({ buyCapToday: 0 }), /daily buy limit/));
  it("after the 3 pm cutoff / before the entry window", () => refused(good({ entryWindowOpen: false }), /entry window/));
  it("safety brake: portfolio down 3% today", () => refused(good({ dailyChangePct: -3.1 }), /safety brake/));
  it("AI failed this run: no new buys", () => refused(good({ aiHealthy: false }), /AI unavailable/));
  it("uncertain state after a failed reconciliation", () => refused(good({ stateCertain: false }), /uncertain/));
  it("muted source cannot trigger", () => refused(good({ triggerTrust: 0.15 }), /muted/));
  it("low-trust source needs a second source", () => refused(good({ triggerTrust: 0.3 }), /second source/));
  it("custom condition in doubt blocks", () => refused(good({ customConditionsClear: false }), /custom condition/));
});

describe("Karthik's rule changes are enforced", () => {
  it("buying paused", () => refused(good({ rules: { ...rules, buying_paused: true } }), /paused/));
  it("sell-everything in force blocks buys", () => refused(good({ rules: { ...rules, sell_all_requested_at: "2026-12-15T10:00:00Z" } }), /sell-everything/));
  it("banned stock", () => refused(good({ rules: { ...rules, banned_symbols: ["acme"] } }), /banned/));
  it("banned sector", () => refused(good({ rules: { ...rules, banned_sectors: ["software"] } }), /sector/));
  it("sector unknown while a ban is active fails safe", () => refused(good({ sector: null, rules: { ...rules, banned_sectors: ["banks"] } }), /sector unknown/));
  it("no trading today", () => refused(good({ rules: { ...rules, no_trade_dates: ["2026-12-14"] } }), /no trading/));
  it("two sources required", () => refused(good({ triggerTrust: 0.8, rules: { ...rules, require_two_sources: true } }), /second source/));
  it("two sources required, second present -> allowed", () => expect(checkTrade(good({ secondSourceAgrees: true, rules: { ...rules, require_two_sources: true } })).ok).toBe(true));
  it("higher cash floor (30%)", () => refused(good({ cash: 35_000, rules: { ...rules, cash_floor_pct: 30 } }), /30% floor/));
  it("cap stock at 5% -> 6% order refused", () => refused(good({ rules: withPositionCap(rules, 5) }), /above 4%/));
});

describe("rules can never be loosened below the rubric", () => {
  const bad = (over: Partial<Rules>) => expect(validateRules({ ...rules, ...over }).ok).toBe(false);
  it("score bar below 0.30", () => bad({ min_score: 0.25 }));
  it("confidence below 0.50", () => bad({ min_confidence: 0.25 }));
  it("materiality below 3", () => bad({ min_materiality: 2 }));
  it("cash floor below 10%", () => bad({ cash_floor_pct: 5 }));
  it("more than 14 positions", () => bad({ max_open_positions: 20 }));
  it("hold longer than 3 days", () => bad({ max_hold_days: 4 }));
  it("stop-loss looser than 3%", () => bad({ stop_loss_pct: 5 }));
  it("position size at or above the cap", () => bad({ position_pct: 10 }));
  it("price filter under $5", () => bad({ min_price: 1 }));
  it("chase limit above 8%", () => bad({ max_chase_pct: 15 }));
  it("cap at 5% gives 4% size and 4.5% trim", () => {
    const r = withPositionCap(rules, 5);
    expect(r.position_pct).toBe(4); expect(r.trim_pct).toBe(4.5); expect(validateRules(r).ok).toBe(true);
  });
  it("raising the cap to 15% keeps size at 6%", () => {
    const r = withPositionCap(rules, 15);
    expect(r.position_pct).toBe(6); expect(r.max_position_pct).toBe(15); expect(validateRules(r).ok).toBe(true);
  });
  it("'be more careful' = 3% size and 0.40 bar is valid", () => expect(validateRules({ ...rules, position_pct: 3, min_score: 0.4 }).ok).toBe(true));
});

describe("sizing", () => {
  it("6% of portfolio in whole shares, limit +0.5%, stop -3%, target +6%", () => {
    const p = planEntry({ equity: 100_000, cash: 100_000, pendingBuyNotional: 0, price: 100, rules });
    expect(p.limit).toBe(100.5);
    expect(p.qty).toBe(59);                       // floor(6000 / 100.5)
    expect(Number.isInteger(p.qty)).toBe(true);
    expect(p.stop).toBeCloseTo(97.49, 2);
    expect(p.target).toBeCloseTo(106.53, 2);
    expect(p.notional / 100_000).toBeLessThanOrEqual(0.06);
  });
  it("never spends below the cash floor", () => {
    const p = planEntry({ equity: 100_000, cash: 12_000, pendingBuyNotional: 0, price: 10, rules });
    expect(100_000 * 0.1).toBeLessThanOrEqual(12_000 - p.notional);
  });
  it("zero shares when nothing is left above the floor", () => {
    expect(planEntry({ equity: 100_000, cash: 10_000, pendingBuyNotional: 0, price: 10, rules }).qty).toBe(0);
  });
  it("deterministic client order id: same day + stock = same id", () => {
    expect(entryClientId("2026-12-14", "aapl")).toBe("2026-12-14-AAPL-buy");
    expect(entryClientId("2026-12-14", "AAPL")).toBe(entryClientId("2026-12-14", "aapl"));
  });
  it("trim: a holding that grew above 9.5% is cut back to 9%", () => {
    const q = trimQty({ qty: 100, price: 100, equity: 100_000, rules });  // 10%
    expect(q).toBe(10);
    expect(trimQty({ qty: 90, price: 100, equity: 100_000, rules })).toBe(0);
  });
});

describe("paper only", () => {
  it("refuses the live endpoint", () => expect(() => assertPaperOnly("https://api.alpaca.markets")).toThrow(/PAPER/));
  it("accepts the paper endpoint", () => expect(() => assertPaperOnly("https://paper-api.alpaca.markets")).not.toThrow());
});
