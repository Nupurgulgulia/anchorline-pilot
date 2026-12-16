import { describe, it, expect } from "vitest";
import { liveSellOrders, stopCoverage } from "../lib/engine";
import type { Order } from "../lib/alpaca";

const o = (x: Partial<Order>): Order => ({ id: "x", client_order_id: "", symbol: "BA", side: "sell", type: "limit", order_class: "", qty: "39", filled_qty: "0",
  filled_avg_price: null, status: "new", limit_price: null, stop_price: null, submitted_at: null, filled_at: null, created_at: "", updated_at: null, legs: null, time_in_force: "gtc", ...x });

describe("bracket protection", () => {
  // A filled bracket buy: take-profit leg live, stop leg "held" inside the parent's legs.
  const bracket = o({ id: "p", side: "buy", status: "filled", order_class: "bracket", legs: [
    o({ id: "tp", type: "limit", status: "new" }),
    o({ id: "sl", type: "stop", status: "held" }),
  ] });

  it("sees the held stop leg inside a bracket", () => {
    const sells = liveSellOrders([bracket], "BA");
    expect(sells.map((s) => s.id).sort()).toEqual(["sl", "tp"]);
    expect(stopCoverage(sells)).toBe(39);
  });
  it("without legs, the stop is invisible (the old bug)", () => {
    expect(stopCoverage(liveSellOrders([{ ...bracket, legs: null }], "BA"))).toBe(0);
  });
  it("counts each order once when it appears flat and nested", () => {
    const sells = liveSellOrders([bracket, o({ id: "sl", type: "stop", status: "held" })], "BA");
    expect(stopCoverage(sells)).toBe(39);
  });
  it("ignores filled, cancelled and other symbols' orders", () => {
    const sells = liveSellOrders([o({ id: "a", type: "stop", status: "canceled" }), o({ id: "b", type: "stop", status: "filled" }), o({ id: "c", type: "stop", symbol: "RIO" })], "BA");
    expect(sells).toHaveLength(0);
  });
});
