import { describe, it, expect } from "vitest";
import { parseFamilies, familyView, sellReasonText } from "@/lib/families";

describe("the 14 families", () => {
  it("default to 14 equal shares, labelled as an assumption", () => {
    const { families, assumption } = parseFamilies(undefined);
    expect(families).toHaveLength(14);
    expect(families[0]).toMatchObject({ id: 1, name: "Family 1" });
    expect(families.reduce((a, f) => a + f.share, 0)).toBeCloseTo(1, 12);
    expect(families.every((f) => Math.abs(f.share - 1 / 14) < 1e-12)).toBe(true);
    expect(assumption).toMatch(/Assumption/);
  });
  it("take names and weights from the setting when all 14 are given", () => {
    const s = Array.from({ length: 14 }, (_, i) => `F${i + 1}:${i === 0 ? 2 : 1}`).join(", ");
    const { families, assumption } = parseFamilies(s);
    expect(families[0]).toMatchObject({ name: "F1", weight: 2 });
    expect(families[0].share).toBeCloseTo(2 / 15, 12);
    expect(assumption).not.toMatch(/Assumption/);
  });
  it("fall back to equal shares if the setting is incomplete", () => {
    expect(parseFamilies("A:1, B:2").families.every((f) => Math.abs(f.share - 1 / 14) < 1e-12)).toBe(true);
  });
});

describe("one family's slice", () => {
  const pool = {
    equity: 98_600, cash: 70_000, startEquity: 100_000,
    holdings: [{ symbol: "BA", qty: 37, avg: 160, price: 150, value: 5_550, pnl: -370, pnlPct: -6.25, buyDay: "2026-12-14", exitBy: "2026-12-16", reason: "777X order", url: "u" }],
    trades: [
      { symbol: "BA", status: "open", qty_filled: 37, buy_price: 160, buy_day: "2026-12-14", reason: "777X order", news_url: "u" },
      { symbol: "RIO", status: "closed", qty_filled: 70, buy_price: 80, buy_day: "2026-12-14", sell_price: 84.8, sell_time: "2026-12-15T15:00:00Z", pnl_usd: 336, pnl_pct: 6, sell_reason: "target", reason: "capital plan" },
      { symbol: "JNJ", status: "closed", qty_filled: 20, buy_price: 250, buy_day: "2026-12-14", sell_price: 242.5, sell_time: "2026-12-15T15:00:00Z", pnl_usd: -150, pnl_pct: -3, sell_reason: "stop", reason: "trial" },
      { symbol: "AZN", status: "cancelled", qty_filled: 0, buy_price: null, reason: "unfilled" },
    ],
  };
  const f = parseFamilies(undefined).families[0];
  const v = familyView(f, pool, sellReasonText);
  it("is the pooled figures times 1/14", () => {
    expect(v.start).toBeCloseTo(100_000 / 14, 6);
    expect(v.value).toBeCloseTo(98_600 / 14, 6);
    expect(v.gain).toBeCloseTo(-1_400 / 14, 6);
    expect(v.cash).toBeCloseTo(5_000, 6);
    expect(v.invested).toBeCloseTo(5_550 / 14, 6);
  });
  it("lists what was bought (filled only) and what was sold, with gains and losses", () => {
    expect(v.bought.map((b) => b.symbol).sort()).toEqual(["BA", "JNJ", "RIO"]);
    expect(v.sold.map((s) => s.symbol).sort()).toEqual(["JNJ", "RIO"]);
    expect(v.realised).toBeCloseTo((336 - 150) / 14, 6);
    expect(v.unrealised).toBeCloseTo(-370 / 14, 6);
    expect(v.sold.find((s) => s.symbol === "JNJ")!.why).toBe("stop-loss hit (fell 3%)");
  });
  it("names the biggest loss", () => {
    expect(v.biggestLoss).toMatchObject({ symbol: "BA", open: true });
    expect(v.biggestLoss!.amount).toBeCloseTo(-370 / 14, 6);
  });
});
