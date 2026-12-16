import { describe, it, expect } from "vitest";
import { sellByDate } from "@/lib/exitPolicy";
import { healthLine } from "@/lib/health";
import { DEFAULT_RULES } from "@/lib/rules";

const s = (date: string) => ({ date, open: "09:30", close: "16:00" });
// Mon 14 .. Fri 18 Dec, then Mon 21 .. Wed 23
const sessions = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23"].map(s);

describe("sell by, from the rules in force now", () => {
  it("follows a hold-days change made after the fill", () => {
    expect(sellByDate(sessions, "2026-12-14", { ...DEFAULT_RULES, max_hold_days: 3 })).toBe("2026-12-16");
    expect(sellByDate(sessions, "2026-12-14", { ...DEFAULT_RULES, max_hold_days: 1 })).toBe("2026-12-14");
  });
  it("is the last trading day of the week when positions are closed before the weekend", () => {
    expect(sellByDate(sessions, "2026-12-17", { ...DEFAULT_RULES, max_hold_days: 3, flatten_on_last_day_of_week: true })).toBe("2026-12-18");
    expect(sellByDate(sessions, "2026-12-17", { ...DEFAULT_RULES, max_hold_days: 3, flatten_on_last_day_of_week: false })).toBe("2026-12-21");
  });
  it("is empty while a sell-everything request is pending", () => {
    expect(sellByDate(sessions, "2026-12-14", { ...DEFAULT_RULES, sell_all_requested_at: "2026-12-16T00:00:00Z" })).toBeNull();
  });
});

describe("dashboard health line", () => {
  const ai = { ok: true, at: "2026-12-16T15:00:00Z" };
  it("says running normally only when run, AI and inbox are all fine", () => {
    const h = healthLine({ lastTickAgeMin: 4, lastInboxAgeMin: 12, aiHealth: ai });
    expect(h.ok).toBe(true);
    expect(h.text).toMatch(/^The system is running normally: last run 4 minutes ago/);
  });
  it("a recent run with the AI down is not normal, and says why", () => {
    const h = healthLine({ lastTickAgeMin: 4, lastInboxAgeMin: 12, aiHealth: { ok: false, at: ai.at } });
    expect(h.ok).toBe(false);
    expect(h.text).toMatch(/AI news reader failed.*no new buys/);
    expect(h.text).not.toMatch(/running normally/);
  });
  it("a stale inbox or a late run is named in plain words", () => {
    expect(healthLine({ lastTickAgeMin: 4, lastInboxAgeMin: 130, aiHealth: ai }).text).toMatch(/inbox was last checked 2 hours ago/);
    expect(healthLine({ lastTickAgeMin: 55, lastInboxAgeMin: 10, aiHealth: ai }).text).toMatch(/last scheduled run finished 55 minutes ago/);
    expect(healthLine({ lastTickAgeMin: 40, lastInboxAgeMin: 10, aiHealth: ai }).ok).toBe(false);
  });
});

import { dayStr } from "@/lib/time";
describe("dayStr", () => {
  it("turns a driver Date, a text date or a timestamp string into YYYY-MM-DD", () => {
    expect(dayStr(new Date(2026, 11, 14))).toBe("2026-12-14");
    expect(dayStr("2026-12-14")).toBe("2026-12-14");
    expect(dayStr("2026-12-14T15:00:00Z")).toBe("2026-12-14");
    expect(dayStr(null)).toBeNull();
    expect(dayStr("Mon Dec 14")).toBeNull();
  });
});
