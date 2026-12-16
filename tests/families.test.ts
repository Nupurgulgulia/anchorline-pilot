import { describe, it, expect } from "vitest";
import { FAMILIES, categoriesOf, whyExcluded, allocate, familyViews, sellReasonText, type FamilyProfile } from "@/lib/families";

describe("the 14 family profiles", () => {
  it("are 14 distinct families whose capital adds up to the $100,000 pilot", () => {
    expect(FAMILIES).toHaveLength(14);
    expect(new Set(FAMILIES.map((f) => f.name)).size).toBe(14);
    expect(FAMILIES.reduce((a, f) => a + f.capital, 0)).toBe(100_000);
    expect(new Set(FAMILIES.map((f) => f.risk)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(FAMILIES.map((f) => f.goal)).size).toBe(14);
  });
});

describe("sector categories", () => {
  it("are read from the SEC industry and company name", () => {
    expect(categoriesOf("Pharmaceutical Preparations")).toContain("biotech_pharma");
    expect(categoriesOf("Search, Detection, Navagation, Guidance, Aeronautical Sys", "Kratos Defense")).toContain("defense");
    expect(categoriesOf("Crude Petroleum & Natural Gas")).toContain("oil_gas");
    expect(categoriesOf("Metal Mining")).toContain("mining");
    expect(categoriesOf("Cable & Other Pay Television Services")).toEqual([]);
    expect(categoriesOf(null)).toEqual([]);
  });
  it("exclude by category or low price", () => {
    const f = FAMILIES[0]; // conservative: no biotech, no crypto, nothing under $20
    expect(whyExcluded(f, ["biotech_pharma"], 100)).toBe("biotech and pharma");
    expect(whyExcluded(f, [], 11.74)).toBe("priced under $20");
    expect(whyExcluded(f, [], 50)).toBeNull();
  });
});

describe("splitting trades between families", () => {
  const fams: FamilyProfile[] = [
    { id: 1, name: "A", poc: "", risk: "Conservative", goal: "a", horizon: "", capital: 3_000, lossLimitPct: 2, excludes: ["biotech_pharma"] },
    { id: 2, name: "B", poc: "", risk: "Growth", goal: "b", horizon: "", capital: 7_000, lossLimitPct: 6, excludes: [] },
  ];
  it("shares an allowed trade by capital, and gives an excluded one to the others", () => {
    const { frac } = allocate(fams, [
      { key: "x", symbol: "X", cost: 1_000, cats: [], price: 50 },
      { key: "y", symbol: "Y", cost: 1_000, cats: ["biotech_pharma"], price: 50 },
    ], true);
    expect(frac.get("x")![0]).toBeCloseTo(0.3, 9);
    expect(frac.get("y")).toEqual([0, 1]);
  });
  it("never puts more into a family than it has; overflow goes to the others and is flagged", () => {
    const { frac, overflow } = allocate(fams, [{ key: "big", symbol: "Y", cost: 9_000, cats: ["biotech_pharma"], price: 50 }], true);
    expect(frac.get("big")![1] * 9_000).toBeCloseTo(7_000, 6);
    expect(frac.get("big")![0] * 9_000).toBeCloseTo(2_000, 6);
    expect(overflow.has("big")).toBe(true);
  });
  it("always gives every lot fully to someone", () => {
    const { frac } = allocate(FAMILIES, [{ key: "z", symbol: "Z", cost: 6_000, cats: ["defense"], price: 10 }], true);
    expect(frac.get("z")!.reduce((a, x) => a + x, 0)).toBeCloseTo(1, 9);
  });
});

describe("family views from the pooled portfolio", () => {
  const pool = {
    sectors: { ORKA: { desc: "Pharmaceutical Preparations", name: "Oruka" }, BA: { desc: "Aircraft", name: "Boeing" }, BMNR: { desc: "Finance services", name: "Bitmine Immersion" } },
    holdings: [{ symbol: "BA", qty: 37, avg: 160, price: 150, value: 5_550, pnl: -370, pnlPct: -6.25, buyDay: "2026-12-14", exitBy: "2026-12-16", reason: "777X order", url: "u" }],
    trades: [
      { id: 1, symbol: "BA", status: "open", qty_filled: 37, buy_price: 160, buy_day: "2026-12-14", reason: "777X order", news_url: "u" },
      { id: 2, symbol: "ORKA", status: "closed", qty_filled: 51, buy_price: 116.84, buy_day: "2026-12-14", sell_price: 113.02, sell_time: "2026-12-15T15:00:00Z", pnl_usd: -194.8, pnl_pct: -3.27, sell_reason: "stop", reason: "trial" },
      { id: 3, symbol: "BMNR", status: "closed", qty_filled: 508, buy_price: 11.74, buy_day: "2026-12-14", sell_price: 11.39, sell_time: "2026-12-15T15:00:00Z", pnl_usd: -177.8, pnl_pct: -2.98, sell_reason: "stop", reason: "buyback" },
      { id: 4, symbol: "AZN", status: "cancelled", qty_filled: 0, buy_price: null, reason: "unfilled" },
    ],
  };
  const { views } = familyViews(pool, sellReasonText);
  it("a family's skipped trades show only the stock and why, never how it did for other families", () => {
    const withSkips = views.filter((v) => v.skipped.length);
    expect(withSkips.length).toBeGreaterThan(0);
    for (const v of withSkips) {
      for (const s of v.skipped) expect(Object.keys(s).sort()).toEqual(["reason", "symbol"]);
      expect(JSON.stringify(v.skipped)).not.toMatch(/-3\.27|-2\.98|families that held/);
    }
  });
  const byId = (id: number) => views.find((v) => v.family.id === id)!;
  it("adds up to the pool", () => {
    expect(views.reduce((a, v) => a + v.invested, 0)).toBeCloseTo(5_550, 6);
    expect(views.reduce((a, v) => a + v.realised, 0)).toBeCloseTo(-194.8 - 177.8, 6);
    expect(views.reduce((a, v) => a + v.value, 0)).toBeCloseTo(100_000 - 370 - 194.8 - 177.8, 6);
  });
  it("a conservative family skips biotech and crypto, and avoids their losses", () => {
    const ram = byId(1);
    expect(ram.sold).toEqual([]);
    expect(ram.skipped.map((s) => s.symbol).sort()).toEqual(["BMNR", "ORKA"]);
    expect(ram.skipped.find((s) => s.symbol === "ORKA")!.reason).toBe("biotech and pharma");
  });
  it("an aggressive family takes a bigger slice of everything", () => {
    const nat = byId(5), iyer = byId(4);
    expect(nat.sold.map((s) => s.symbol).sort()).toEqual(["BMNR", "ORKA"]);
    expect(Math.abs(nat.realised)).toBeGreaterThan(Math.abs(iyer.realised));
    expect(nat.gainPct).toBeLessThan(byId(1).gainPct);
  });
  it("flags the loss limit", () => {
    for (const v of views) expect(["ok", "near", "beyond"]).toContain(v.limit.status);
    const krish = byId(2);
    expect(krish.limit.usedPct).toBeCloseTo((-krish.gainPct / 1.5) * 100, 6);
  });
});
