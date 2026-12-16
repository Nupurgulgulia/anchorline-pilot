import { describe, it, expect, vi, beforeEach } from "vitest";

// ---- in-memory Alpaca + database ----
const state = vi.hoisted(() => ({
  ordersById: new Map<string, { status: string; client_order_id: string }>(),
  liveSells: [] as { id: string; symbol: string; side: string; type: string; status: string; qty: string; filled_qty: string; legs: null }[],
  cancelWorks: false,
  submitted: [] as string[],
  full: [] as Record<string, unknown>[],
  openTrades: [] as Record<string, unknown>[],
  alerts: [] as string[],
}));

vi.mock("../lib/env", async (orig) => {
  const real: any = await orig();
  return { ...real, env: new Proxy(real.env, { get: (t, k) => (k === "dryRun" ? false : t[k]) }) };
});
vi.mock("../lib/db", () => ({ q: vi.fn(async () => state.openTrades), one: vi.fn(async () => null) }));
vi.mock("../lib/mail", () => ({ alertTeam: vi.fn(async (key: string, subject: string) => { state.alerts.push(subject); }) }));
vi.mock("../lib/alpaca", async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    alpaca: {
      orderByClientId: vi.fn(async (id: string) => state.ordersById.get(id) ?? null),
      orders: vi.fn(async () => state.liveSells),
      cancelOrder: vi.fn(async (id: string) => { if (state.cancelWorks) state.liveSells = state.liveSells.filter((o) => o.id !== id); else throw new Error("cancel refused"); }),
      submitOrder: vi.fn(async (o: { client_order_id: string }) => { state.submitted.push(o.client_order_id); state.full.push(o); state.ordersById.set(o.client_order_id, { status: "accepted", client_order_id: o.client_order_id }); return o; }),
    },
  };
});


import { exitDecisions, overduePositions, runExits, runOverdueWatchdog } from "../lib/engine";
import { exitByDate, sellByDate } from "../lib/exitPolicy";
import { sessionMoments, sessionTimes, tradingDayNumber } from "../lib/calendar";
import { DEFAULT_RULES } from "../lib/rules";

beforeEach(() => {
  state.ordersById.clear(); state.liveSells = []; state.cancelWorks = true;
  state.submitted = []; state.full = []; state.openTrades = []; state.alerts = [];
});

// Week of 14 Dec (Mon-Fri), and the Christmas week: Thu 24 Dec closes at 13:00, Fri 25 Dec is a holiday.
const dec = ["14", "15", "16", "17", "18"].map((d) => ({ date: `2026-12-${d}`, open: "09:30", close: "16:00" }));
const xmas = [
  { date: "2026-12-21", open: "09:30", close: "16:00" }, { date: "2026-12-22", open: "09:30", close: "16:00" },
  { date: "2026-12-23", open: "09:30", close: "16:00" }, { date: "2026-12-24", open: "09:30", close: "13:00" },
  { date: "2026-12-28", open: "09:30", close: "16:00" }, { date: "2026-12-29", open: "09:30", close: "16:00" },
];
const pos = (symbol: string, qty: number, cur: number, avg: number): any => ({ symbol, qty: String(qty), side: "long", current_price: String(cur), avg_entry_price: String(avg) });
const trade = (id: number, symbol: string, buy_day: string, status = "open"): any => ({ id, symbol, buy_day, status });
const R = { ...DEFAULT_RULES };
const noFlatten = { ...DEFAULT_RULES, flatten_on_last_day_of_week: false };

describe("day count: one definition of day 1, weekends and holidays skipped", () => {
  it("bought Mon, Tue, Wed; morning of Wed: Mon is day 3 (sold), Tue day 2 (loser sold, winner kept), Wed day 1 (kept)", () => {
    const d = exitDecisions({ rules: R, sessions: dec, today: "2026-12-16", slot: "morning",
      positions: [pos("MON", 10, 99, 100), pos("TUEL", 10, 99, 100), pos("TUEW", 10, 101, 100), pos("WED", 10, 99, 100)],
      openTrades: [trade(1, "MON", "2026-12-14"), trade(2, "TUEL", "2026-12-15"), trade(3, "TUEW", "2026-12-15"), trade(4, "WED", "2026-12-16")] });
    const by = Object.fromEntries(d.map((x) => [x.symbol, x]));
    expect(by.MON).toMatchObject({ tradingDay: 3, exit: true, reason: "max_hold", sellBy: "2026-12-16" });
    expect(by.TUEL).toMatchObject({ tradingDay: 2, exit: true, reason: "time" });
    expect(by.TUEW).toMatchObject({ tradingDay: 2, exit: false, sellBy: "2026-12-17" });
    expect(by.WED).toMatchObject({ tradingDay: 1, exit: false, sellBy: "2026-12-18" });
  });

  it("holiday in between: bought Wed 23 Dec, day 2 is Thu 24 (half day), day 3 is Mon 28 (Fri 25 and the weekend skipped)", () => {
    expect(tradingDayNumber(xmas, "2026-12-23", "2026-12-24")).toBe(2);
    expect(tradingDayNumber(xmas, "2026-12-23", "2026-12-28")).toBe(3);
    expect(exitByDate(xmas, "2026-12-23", noFlatten)).toBe("2026-12-28");
    expect(sellByDate(xmas, "2026-12-23", noFlatten)).toBe("2026-12-28");        // shown sell-by = stored exit-by
    expect(sellByDate(xmas, "2026-12-23", R)).toBe("2026-12-24");                // with flatten-before-weekend: the half day
  });

  it("half-day close: the late safety slot moves with the close (13:00 ET close -> 12:30 ET = 17:30 UTC)", () => {
    const m = sessionMoments(sessionTimes(xmas[3]), R);
    expect(m.sameDayExitAt.toISOString()).toBe("2026-12-24T17:30:00.000Z");
  });
});

describe("failure cases", () => {
  it("missed late run: a day-3 position still held next morning is day 4 -> sold (max_hold) and flagged as overdue", () => {
    const d = exitDecisions({ rules: R, sessions: dec, today: "2026-12-17", slot: "morning",
      positions: [pos("BA", 39, 150, 151)], openTrades: [trade(7, "BA", "2026-12-14")] });
    expect(d[0]).toMatchObject({ tradingDay: 4, exit: true, reason: "max_hold" });
    expect(overduePositions(d, "2026-12-17").map((x) => x.symbol)).toEqual(["BA"]);
    expect(overduePositions(d, "2026-12-16")).toEqual([]);                      // on its sell-by day it is not yet overdue
  });

  it("rejected sell: the trade is 'closing' but still held; the late run retries under the same trade id (-r1), not a new one", async () => {
    state.openTrades = [trade(7, "BA", "2026-12-14", "closing")];
    state.ordersById.set("2026-12-16-BA-sell-7", { status: "rejected", client_order_id: "2026-12-16-BA-sell-7" });
    const book: any = { positions: [pos("BA", 39, 150, 151)], openOrders: [], certain: true };
    expect(await runExits({ rules: R, sessions: dec, book, slot: "late", now: new Date("2026-12-16T20:30:00Z"), log: [] })).toBe(true);
    expect(state.submitted).toEqual(["2026-12-16-BA-sell-7-r1"]);
    expect(state.alerts).toEqual(["Anchorline sold BA late, before today's close"]);
  });

  it("the same sell is never sent twice on one day (second run finds it already sent)", async () => {
    state.openTrades = [trade(7, "BA", "2026-12-14")];
    const book: any = { positions: [pos("BA", 39, 150, 151)], openOrders: [], certain: true };
    await runExits({ rules: R, sessions: dec, book, slot: "morning", now: new Date("2026-12-16T14:45:00Z"), log: [] });
    state.openTrades = [trade(7, "BA", "2026-12-14", "closing")];             // after the first sell, as the database has it
    await runExits({ rules: R, sessions: dec, book, slot: "late", now: new Date("2026-12-16T20:30:00Z"), log: [] });
    expect(state.submitted).toEqual(["2026-12-16-BA-sell-7"]);
  });

  it("an 'open' trade wins over an older 'closing' row for the same symbol", () => {
    const d = exitDecisions({ rules: R, sessions: dec, today: "2026-12-16", slot: "morning", positions: [pos("BA", 39, 150, 151)],
      openTrades: [trade(9, "BA", "2026-12-16", "open"), trade(7, "BA", "2026-12-14", "closing")] });
    expect(d[0].tradeId).toBe(9);
  });

  it("bracket leg already filled: no position left -> nothing to sell; a partly sold position sells only what is left", () => {
    const gone = exitDecisions({ rules: R, sessions: dec, today: "2026-12-16", slot: "morning", positions: [], openTrades: [trade(7, "BA", "2026-12-14")] });
    expect(gone).toEqual([]);
    const part = exitDecisions({ rules: R, sessions: dec, today: "2026-12-16", slot: "morning", positions: [pos("BA", 12, 150, 151)], openTrades: [trade(7, "BA", "2026-12-14")] });
    expect(part[0]).toMatchObject({ qty: 12, exit: true });
  });
});

describe("overdue watchdog", () => {
  it("emails the team in plain words when a position is held past its sell-by date", async () => {
    state.openTrades = [trade(7, "BA", "2026-12-14"), trade(8, "ORCL", "2026-12-15")];
    const book: any = { positions: [pos("BA", 39, 150, 151), pos("ORCL", 55, 110, 107)], openOrders: [], certain: true };
    const out = await runOverdueWatchdog({ rules: R, sessions: dec, book, today: "2026-12-17", log: [] });
    expect(out).toEqual(["BA"]);
    expect(state.alerts).toEqual(["Anchorline still holds BA past the sell-by date"]);
  });
  it("says nothing when every position is within its sell-by date", async () => {
    state.openTrades = [trade(7, "BA", "2026-12-14")];
    const book: any = { positions: [pos("BA", 39, 150, 151)], openOrders: [], certain: true };
    expect(await runOverdueWatchdog({ rules: R, sessions: dec, book, today: "2026-12-16", log: [] })).toEqual([]);
    expect(state.alerts).toEqual([]);
  });
});
