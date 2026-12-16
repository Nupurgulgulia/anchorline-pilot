import { describe, it, expect } from "vitest";
import { bestWorst, dayLabel } from "@/lib/format";

describe("dates shown as '17 Dec'", () => {
  it("text dates, driver Date objects and timestamps", () => {
    expect(dayLabel("2026-12-17")).toBe("17 Dec");
    expect(dayLabel(new Date(2026, 11, 15))).toBe("15 Dec");               // what the database driver returns for DATE columns
    expect(dayLabel("2026-12-04T20:30:00Z")).toBe("4 Dec");
    expect(dayLabel(null)).toBe("–");
    expect(dayLabel("Tue Dec 15 2026")).toBe("–");                         // never the raw JS date string
  });
});

describe("best and worst completed trade", () => {
  const t = (symbol: string, pnl: number, ex: number) => ({ symbol, pnl_pct: pnl, excess_pct: ex, reason: `${symbol} news` });
  it("both lines carry the same two figures in the same units (stock %, vs S&P 500 in points)", () => {
    const r = bestWorst([t("NET", 6.01, 5.2), t("BA", -2.1, -1.4), t("RIO", -1, 0.3)]);
    expect(r.map((x) => x.label)).toEqual(["Best", "Worst"]);
    expect(r[0]).toMatchObject({ symbol: "NET", returnPct: 6.01, vsSpyPts: 5.2 });
    expect(r[1]).toMatchObject({ symbol: "BA", returnPct: -2.1, vsSpyPts: -1.4 });
    for (const x of r) expect(Object.keys(x).sort()).toEqual(["label", "returnPct", "symbol", "vsSpyPts", "why"]);
  });
  it("one trade -> only 'Best'; none or no S&P result -> empty", () => {
    expect(bestWorst([t("NET", 6, 5)]).map((x) => x.label)).toEqual(["Best"]);
    expect(bestWorst([])).toEqual([]);
    expect(bestWorst([{ symbol: "X", pnl_pct: 1, excess_pct: null, reason: "" }])).toEqual([]);
  });
});
