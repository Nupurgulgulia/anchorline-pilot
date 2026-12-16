import { describe, it, expect } from "vitest";
import { applyOperations, isVagueCaution, MIN_SCORE_MAX, type Operation } from "@/lib/inboxLogic";
import { DEFAULT_RULES, type Rules } from "@/lib/rules";
import { conditionCacheKey } from "@/lib/engine";

const ctx = { now: new Date("2026-12-16T10:00:00Z"), emailId: 1, summary: "" };
const add = (value: string): Operation => ({ field: "custom_conditions", op: "add", value } as Operation);

describe("vague caution becomes a concrete rule", () => {
  it('"be more careful" raises the bar by 0.1 and requires two sources, and is not stored as free text', () => {
    const r = applyOperations(DEFAULT_RULES, [add("Be more careful")], ctx);
    expect(r.rules.min_score).toBeCloseTo(DEFAULT_RULES.min_score + 0.1, 5);
    expect(r.rules.require_two_sources).toBe(true);
    expect(r.rules.custom_conditions).toEqual([]);
    expect(r.changes[0]).toBe(`"Be more careful" was applied as a concrete rule: the entry score bar went from 0.30 to 0.40, and every buy now needs a second news source to agree. It was not stored as a free-text condition.`);
  });
  it('"more conservative" too; never above the maximum', () => {
    const high: Rules = { ...DEFAULT_RULES, min_score: 1.95 };
    const r = applyOperations(high, [add("please trade more conservatively")], ctx);
    expect(r.rules.min_score).toBe(MIN_SCORE_MAX);
    const top = applyOperations({ ...DEFAULT_RULES, min_score: MIN_SCORE_MAX }, [add("be more cautious")], ctx);
    expect(top.rules.min_score).toBe(MIN_SCORE_MAX);
    expect(top.changes[0]).toContain("already at its maximum");
  });
  it("specific conditions stay free text", () => {
    for (const t of ["no biotech", "be careful with biotech", "avoid stocks under $10", "no crypto-linked companies"]) expect(isVagueCaution(t)).toBe(false);
    for (const t of ["be more careful", "More conservative please", "play it safe", "be cautious"]) expect(isVagueCaution(t)).toBe(true);
  });
  it("a free-text condition reply says plainly it is checked before every buy and can block buys", () => {
    const r = applyOperations(DEFAULT_RULES, [add("no biotech")], ctx);
    expect(r.changes[0]).toMatch(/checks it before every buy/);
    expect(r.changes[0]).toMatch(/can block buys/);
  });
  it("removing by a phrase with special characters works", () => {
    const start: Rules = { ...DEFAULT_RULES, custom_conditions: [{ text: "avoid stocks under $10", added_at: "x", email_id: 1 }, { text: "no biotech", added_at: "x", email_id: 1 }] };
    const r = applyOperations(start, [{ field: "custom_conditions", op: "remove", value: "under $10" } as Operation], ctx);
    expect(r.rules.custom_conditions.map((c) => c.text)).toEqual(["no biotech"]);
  });
});

describe("condition check cache", () => {
  it("same conditions, stock and day share one AI answer; any change makes a new key", () => {
    const k = conditionCacheKey(["no biotech"], "ba", "2026-12-16");
    expect(k).toBe(conditionCacheKey(["no biotech"], "BA", "2026-12-16"));
    expect(k).not.toBe(conditionCacheKey(["no biotech"], "BA", "2026-12-17"));
    expect(k).not.toBe(conditionCacheKey(["no biotech"], "RIO", "2026-12-16"));
    expect(k).not.toBe(conditionCacheKey(["no biotech", "no crypto"], "BA", "2026-12-16"));
  });
});
