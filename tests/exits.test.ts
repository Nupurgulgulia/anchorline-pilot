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

import { exitDecisions, exitPosition, pickExitClientId, runExits, runTrims, tradePnl } from "../lib/engine";
import { DEFAULT_RULES } from "../lib/rules";

beforeEach(() => {
  state.ordersById.clear();
  state.liveSells = [{ id: "leg1", symbol: "BA", side: "sell", type: "stop", status: "held", qty: "39", filled_qty: "0", legs: null }];
  state.cancelWorks = false;
  state.submitted = [];
  state.full = [];
  state.openTrades = [];
  state.alerts = [];
});

describe("exit retries", () => {
  it("cancel fails, nothing is sold and false is returned; next run cancel works and the sell goes out", async () => {
    vi.useFakeTimers();
    const log: string[] = [];
    const first = exitPosition({ symbol: "BA", qty: 39, reason: "time", tradeId: 7, tradeDate: "2026-12-16", log });
    await vi.runAllTimersAsync();
    expect(await first).toBe(false);
    expect(state.submitted).toEqual([]);

    state.cancelWorks = true;                                   // next tick
    const second = exitPosition({ symbol: "BA", qty: 39, reason: "time", tradeId: 7, tradeDate: "2026-12-16", log });
    await vi.runAllTimersAsync();
    expect(await second).toBe(true);
    expect(state.submitted).toEqual(["2026-12-16-BA-sell-7"]);
    vi.useRealTimers();
  });

  it("an old rejected order with the same client id does not block a new sell", async () => {
    state.ordersById.set("2026-12-16-BA-sell-7", { status: "rejected", client_order_id: "2026-12-16-BA-sell-7" });
    state.liveSells = [];
    const ok = await exitPosition({ symbol: "BA", qty: 39, reason: "time", tradeId: 7, tradeDate: "2026-12-16", log: [] });
    expect(ok).toBe(true);
    expect(state.submitted).toEqual(["2026-12-16-BA-sell-7-r1"]);
  });

  it("a live or filled order with the same id counts as sent (no double sell)", async () => {
    for (const status of ["new", "accepted", "partially_filled", "pending_new", "filled"]) {
      state.ordersById.set("x", { status, client_order_id: "x" });
      expect(await pickExitClientId("x")).toEqual({ id: "x", alreadySent: true });
    }
    state.ordersById.set("2026-12-16-BA-sell-7", { status: "filled", client_order_id: "2026-12-16-BA-sell-7" });
    expect(await exitPosition({ symbol: "BA", qty: 39, reason: "time", tradeId: 7, tradeDate: "2026-12-16", log: [] })).toBe("already_sent");
    expect(state.submitted).toEqual([]);
    for (const status of ["canceled", "expired", "rejected"]) {
      state.ordersById.set("y", { status, client_order_id: "y" });
      expect(await pickExitClientId("y")).toEqual({ id: "y-r1", alreadySent: false });
    }
  });

  it("runExits reports false when an exit could not go out, so the slot is not marked done and the next run retries", async () => {
    vi.useFakeTimers();
    const book: any = { positions: [{ symbol: "BA", qty: "39", side: "long", current_price: "150", avg_entry_price: "151" }], openOrders: [], certain: true };
    const args: any = { rules: { banned_symbols: [] }, sessions: [], book, slot: "late", now: new Date("2026-12-16T20:00:00Z"), log: [] };
    const p1 = runExits(args); await vi.runAllTimersAsync();
    expect(await p1).toBe(false);
    state.cancelWorks = true;
    const p2 = runExits(args); await vi.runAllTimersAsync();
    expect(await p2).toBe(true);
    expect(state.submitted).toHaveLength(1);
    vi.useRealTimers();
  });
});

describe("trims", () => {
  it("after a partial trim, the remaining shares get a new stop and target in the same run", async () => {
    vi.useFakeTimers();
    state.cancelWorks = true;
    const book: any = { positions: [{ symbol: "BA", qty: "60", side: "long", current_price: "200", avg_entry_price: "190" }], openOrders: [], certain: true };
    const log: string[] = [];
    const p = runTrims({ rules: DEFAULT_RULES, book, equity: 100000, now: new Date("2026-12-16T16:00:00Z"), log });
    await vi.runAllTimersAsync(); await p;
    vi.useRealTimers();
    // 60 x $200 = 12% of $100k; trimmed back to 9% = 45 shares, so 15 sold
    expect(state.full[0]).toMatchObject({ symbol: "BA", qty: "15", side: "sell", type: "market" });
    expect(state.full[1]).toMatchObject({ symbol: "BA", qty: "45", side: "sell", order_class: "oco",
      stop_loss: { stop_price: String(Math.round(190 * (1 - DEFAULT_RULES.stop_loss_pct / 100) * 100) / 100) } });
    expect(log.join("\n")).toMatch(/stop and target put back on the remaining 45 shares/);
  });
});

describe("trade P&L over every sale", () => {
  it("counts the trimmed shares at their own price, not the last sale price times the remainder", () => {
    // bought 60 at $100; trimmed 15 at $110; the other 45 stopped out at $97
    const r = tradePnl(100, [{ qty: 15, price: 110 }, { qty: 45, price: 97 }])!;
    expect(r.pnl).toBe(15 * 10 + 45 * -3);                       // +150 - 135 = +15
    expect(r.avgSell).toBeCloseTo((15 * 110 + 45 * 97) / 60, 4);
    expect(r.pnlPct).toBeCloseTo((r.avgSell / 100 - 1) * 100, 6);
  });
  it("no sales -> no P&L", () => { expect(tradePnl(100, [])).toBeNull(); });
});

const cal = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"].map((date) => ({ date, open: "09:30", close: "16:00" }));
const pos = (symbol: string, cur: string, avg: string): any => ({ symbol, qty: "10", side: "long", current_price: cur, avg_entry_price: avg });
const trade = (id: number, symbol: string, buy_day: string): any => ({ id, symbol, buy_day, status: "open" });

describe("3-day rule on 16 Dec", () => {
  it("morning slot: everything bought 14 Dec (day 3) is sold; a day-2 winner is kept; a day-2 loser goes on day 2", () => {
    const d = exitDecisions({ rules: DEFAULT_RULES, sessions: cal, today: "2026-12-16", slot: "morning",
      positions: [pos("BA", "150", "151"), pos("KTOS", "99", "100"), pos("ORCL", "110", "107"), pos("FHB", "20", "21")],
      openTrades: [trade(1, "BA", "2026-12-14"), trade(2, "KTOS", "2026-12-14"), trade(3, "ORCL", "2026-12-15"), trade(4, "FHB", "2026-12-15")] });
    const by = Object.fromEntries(d.map((x) => [x.symbol, x]));
    expect(by.BA).toMatchObject({ exit: true, reason: "max_hold", tradingDay: 3, sellBy: "2026-12-16", lastDay: true });
    expect(by.KTOS).toMatchObject({ exit: true, reason: "max_hold", tradingDay: 3 });
    expect(by.ORCL).toMatchObject({ exit: false, tradingDay: 2, sellBy: "2026-12-17" });
    expect(by.FHB.exit).toBe(DEFAULT_RULES.normal_exit_day <= 2);
  });

  it("safeguard: still held on its last day at close minus 30 min -> sold then, and the team is alerted in plain words", async () => {
    vi.useFakeTimers();
    state.cancelWorks = true;
    state.openTrades = [trade(7, "BA", "2026-12-14")];
    const book: any = { positions: [pos("BA", "150", "151")], openOrders: [], certain: true };
    const p = runExits({ rules: { ...DEFAULT_RULES }, sessions: cal, book, slot: "late", now: new Date("2026-12-16T20:30:00Z"), log: [] });
    await vi.runAllTimersAsync();
    expect(await p).toBe(true);
    vi.useRealTimers();
    expect(state.full[0]).toMatchObject({ symbol: "BA", side: "sell", type: "market" });
    expect(state.alerts).toEqual(["Anchorline sold BA late, before today's close"]);
  });

  it("no alert when the morning sell was already sent (the late slot finds it and does nothing)", async () => {
    state.openTrades = [trade(7, "BA", "2026-12-14")];
    state.ordersById.set("2026-12-16-BA-sell-7", { status: "filled", client_order_id: "2026-12-16-BA-sell-7" });
    const book: any = { positions: [pos("BA", "150", "151")], openOrders: [], certain: true };
    expect(await runExits({ rules: { ...DEFAULT_RULES }, sessions: cal, book, slot: "late", now: new Date("2026-12-16T20:30:00Z"), log: [] })).toBe(true);
    expect(state.submitted).toEqual([]);
    expect(state.alerts).toEqual([]);
  });

  it("works when the database returns buy_day as a Date object (the bug that made every position 'day 0')", () => {
    const d = exitDecisions({ rules: DEFAULT_RULES, sessions: cal, today: "2026-12-16", slot: "morning",
      positions: [pos("BA", "150", "151"), pos("ORCL", "110", "107")],
      openTrades: [{ id: 1, symbol: "BA", buy_day: new Date(2026, 11, 14), status: "open" } as any, { id: 3, symbol: "ORCL", buy_day: new Date(2026, 11, 15), status: "open" } as any] });
    expect(d[0]).toMatchObject({ symbol: "BA", buyDay: "2026-12-14", tradingDay: 3, exit: true, reason: "max_hold" });
    expect(d[1]).toMatchObject({ symbol: "ORCL", buyDay: "2026-12-15", tradingDay: 2, exit: false });
  });
});
