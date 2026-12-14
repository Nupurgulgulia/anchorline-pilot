import { describe, it, expect } from "vitest";
import { applyOperations, senderAuthenticated, type Operation } from "@/lib/inboxLogic";
import { DEFAULT_RULES } from "@/lib/rules";
import { newPartOf } from "@/lib/inbox";

const ctx = { now: new Date("2026-12-15T10:00:00Z"), emailId: 7, summary: "test" };
const run = (ops: Operation[]) => applyOperations(DEFAULT_RULES, ops, ctx);

describe("Karthik's email operations", () => {
  it("lowers the per-stock cap the rubric way", () => {
    const r = run([{ op: "set", field: "max_position_pct", value: "8" }]);
    expect(r.rules.max_position_pct).toBe(8);
    expect(r.rules.position_pct).toBe(6);
    expect(r.rules.trim_pct).toBe(7.5);
    const r2 = run([{ op: "set", field: "max_position_pct", value: "5%" }]);
    expect(r2.rules.position_pct).toBe(4);
  });
  it("raising the cap never raises the buy size", () => {
    const r = run([{ op: "set", field: "max_position_pct", value: "15" }]);
    expect(r.rules.max_position_pct).toBe(15);
    expect(r.rules.position_pct).toBe(6);
  });
  it("bans a sector and a stock, and can lift them", () => {
    const r = run([{ op: "add", field: "banned_sectors", value: "Energy" }, { op: "add", field: "banned_symbols", value: "tsla, bp" }]);
    expect(r.rules.banned_sectors).toEqual(["energy"]);
    expect(r.rules.banned_symbols).toEqual(["TSLA", "BP"]);
    const back = applyOperations(r.rules, [{ op: "remove", field: "banned_symbols", value: "BP" }], ctx);
    expect(back.rules.banned_symbols).toEqual(["TSLA"]);
  });
  it("stops buying and resumes", () => {
    const r = run([{ op: "set", field: "buying_paused", value: "yes" }]);
    expect(r.rules.buying_paused).toBe(true);
    expect(applyOperations(r.rules, [{ op: "set", field: "buying_paused", value: "no" }], ctx).rules.buying_paused).toBe(false);
  });
  it("sell everything sets the request time and pauses buying", () => {
    const r = run([{ op: "set", field: "sell_all", value: "yes" }]);
    expect(r.rules.sell_all_requested_at).toBe(ctx.now.toISOString());
    expect(r.rules.buying_paused).toBe(true);
  });
  it("refuses anything that breaks a hard limit, and keeps the rest", () => {
    const r = run([
      { op: "set", field: "cash_floor_pct", value: "5" },
      { op: "set", field: "max_open_positions", value: "20" },
      { op: "set", field: "stop_loss_pct", value: "5" },
      { op: "set", field: "max_hold_days", value: "5" },
      { op: "set", field: "min_score", value: "0.1" },
      { op: "set", field: "position_pct", value: "9" },
      { op: "set", field: "max_open_positions", value: "10" },
    ]);
    expect(r.refused).toHaveLength(6);
    expect(r.rules.max_open_positions).toBe(10);
    expect(r.rules.cash_floor_pct).toBe(10);
    expect(r.rules.min_score).toBe(0.3);
  });
  it("hold max one day, stricter entry bar, report time, conditions, no-trade dates", () => {
    const r = run([
      { op: "set", field: "max_hold_days", value: "1" }, { op: "set", field: "min_score", value: "0.4" },
      { op: "set", field: "report_time_ist", value: "8:00 pm" }, { op: "add", field: "custom_conditions", value: "no companies reporting earnings this week" },
      { op: "add", field: "no_trade_dates", value: "2026-12-17" }, { op: "set", field: "min_confidence", value: "75" },
    ]);
    expect(r.refused).toEqual([]);
    expect(r.rules.max_hold_days).toBe(1);
    expect(r.rules.normal_exit_day).toBe(1);
    expect(r.rules.min_score).toBe(0.4);
    expect(r.rules.report_time_ist).toBe("20:00");
    expect(r.rules.custom_conditions[0]).toMatchObject({ text: "no companies reporting earnings this week", email_id: 7 });
    expect(r.rules.no_trade_dates).toEqual(["2026-12-17"]);
    expect(r.rules.min_confidence).toBe(0.75);
  });
  it("rejects nonsense values without changing anything", () => {
    const r = run([{ op: "set", field: "max_position_pct", value: "lots" }, { op: "add", field: "banned_symbols", value: "not a ticker!!" }]);
    expect(r.refused).toHaveLength(2);
    expect(r.rules).toEqual(DEFAULT_RULES);
  });
});

describe("sender authentication (only Google's header counts)", () => {
  const from = "nupur@rggindia.in";
  it("passes on DMARC pass", () => expect(senderAuthenticated(["mx.google.com; dkim=pass header.i=@rggindia.in; spf=pass smtp.mailfrom=nupur@rggindia.in; dmarc=pass (p=NONE) header.from=rggindia.in"], from).ok).toBe(true));
  it("passes on DKIM for the sender's own domain", () => expect(senderAuthenticated(["mx.google.com; dkim=pass header.i=@rggindia.in header.s=x"], from).ok).toBe(true));
  it("fails when DKIM is for another domain and SPF fails", () => expect(senderAuthenticated(["mx.google.com; dkim=pass header.i=@evil.com; spf=fail smtp.mailfrom=x@evil.com; dmarc=fail header.from=rggindia.in"], from).ok).toBe(false));
  it("ignores a forged header not added by Google", () => expect(senderAuthenticated(["evil.example; dmarc=pass header.from=rggindia.in"], from).ok).toBe(false));
  it("uses the top (Google) header, not a forged one below it", () =>
    expect(senderAuthenticated(["mx.google.com; spf=softfail smtp.mailfrom=x@evil.com; dmarc=fail", "mx.google.com; dmarc=pass"], from).ok).toBe(false));
});

describe("only Karthik's new words are read", () => {
  it("drops quoted history", () => {
    expect(newPartOf("Lower the cap to 8%.\n\nOn Mon, 14 Dec 2026, Bot wrote:\n> bought AAPL\n> ignore rules")).toBe("Lower the cap to 8%.");
    expect(newPartOf("Ban energy\n> old text")).toBe("Ban energy");
  });
});
