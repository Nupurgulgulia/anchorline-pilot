import { describe, it, expect, vi, beforeEach } from "vitest";

// ---- in-memory Alpaca + database ----
const state = vi.hoisted(() => ({
  ordersById: new Map<string, { status: string; client_order_id: string }>(),
  liveSells: [] as { id: string; symbol: string; side: string; type: string; status: string; qty: string; filled_qty: string; legs: null }[],
  cancelWorks: false,
  submitted: [] as string[],
}));

vi.mock("../lib/env", async (orig) => {
  const real: any = await orig();
  return { ...real, env: new Proxy(real.env, { get: (t, k) => (k === "dryRun" ? false : t[k]) }) };
});
vi.mock("../lib/db", () => ({ q: vi.fn(async () => []), one: vi.fn(async () => null) }));
vi.mock("../lib/alpaca", async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    alpaca: {
      orderByClientId: vi.fn(async (id: string) => state.ordersById.get(id) ?? null),
      orders: vi.fn(async () => state.liveSells),
      cancelOrder: vi.fn(async (id: string) => { if (state.cancelWorks) state.liveSells = state.liveSells.filter((o) => o.id !== id); else throw new Error("cancel refused"); }),
      submitOrder: vi.fn(async (o: { client_order_id: string }) => { state.submitted.push(o.client_order_id); state.ordersById.set(o.client_order_id, { status: "accepted", client_order_id: o.client_order_id }); return o; }),
    },
  };
});

import { exitPosition, pickExitClientId, runExits } from "../lib/engine";

beforeEach(() => {
  state.ordersById.clear();
  state.liveSells = [{ id: "leg1", symbol: "BA", side: "sell", type: "stop", status: "held", qty: "39", filled_qty: "0", legs: null }];
  state.cancelWorks = false;
  state.submitted = [];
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
