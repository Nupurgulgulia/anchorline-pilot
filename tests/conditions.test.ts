import { describe, it, expect } from "vitest";
import { applyOperations, type Operation } from "@/lib/inboxLogic";
import { DEFAULT_RULES, type Rules } from "@/lib/rules";

const ctx = { now: new Date("2026-12-16T10:00:00Z"), emailId: 1, summary: "" };
const withConds = (...texts: string[]): Rules => ({
  ...DEFAULT_RULES, custom_conditions: texts.map((text) => ({ text, added_at: "2026-12-15T00:00:00Z", email_id: 1 })),
});
const op = (o: Partial<Operation>): Operation => ({ field: "custom_conditions", op: "remove", value: "", ...o } as Operation);
const texts = (r: Rules) => r.custom_conditions.map((c) => c.text);

describe("custom conditions by email", () => {
  it("an empty remove is refused and removes nothing; the reply lists the conditions", () => {
    const r = applyOperations(withConds("no biotech", "avoid stocks under $10"), [op({ value: "" })], ctx);
    expect(texts(r.rules)).toEqual(["no biotech", "avoid stocks under $10"]);
    expect(r.refused[0]).toMatch(/say which condition/);
    expect(r.refused[0]).toContain('1) "no biotech"');
    expect(r.refused[0]).toContain('2) "avoid stocks under $10"');
  });

  it('removing "tech" does not remove "no biotech"', () => {
    const r = applyOperations(withConds("no biotech", "no tech stocks"), [op({ value: "tech" })], ctx);
    expect(texts(r.rules)).toEqual(["no biotech"]);
    expect(r.changes[0]).toBe('condition removed: "no tech stocks"');
  });

  it('"tech" with no whole-word match removes nothing and says what exists', () => {
    const r = applyOperations(withConds("no biotech"), [op({ value: "tech" })], ctx);
    expect(texts(r.rules)).toEqual(["no biotech"]);
    expect(r.refused[0]).toMatch(/no condition matches "tech".*1\) "no biotech"/);
  });

  it("several matches are refused; removing by number works", () => {
    const start = withConds("no mining stocks", "no mining in Africa");
    const many = applyOperations(start, [op({ value: "mining" })], ctx);
    expect(texts(many.rules)).toHaveLength(2);
    expect(many.refused[0]).toMatch(/matches 2 conditions/);
    const byNum = applyOperations(start, [op({ value: "2" })], ctx);
    expect(texts(byNum.rules)).toEqual(["no mining stocks"]);
    expect(applyOperations(start, [op({ value: "#3" })], ctx).refused[0]).toMatch(/there is no condition 3/);
  });

  it("adding the same condition twice stores it once", () => {
    const once = applyOperations(DEFAULT_RULES, [op({ op: "add", value: "No biotech." })], ctx);
    const twice = applyOperations(once.rules, [op({ op: "add", value: "no  biotech" })], ctx);
    expect(texts(twice.rules)).toEqual(["No biotech."]);
    expect(twice.changes[0]).toMatch(/already in force/);
    const sameEmail = applyOperations(DEFAULT_RULES, [op({ op: "add", value: "no biotech" }), op({ op: "add", value: "No Biotech" })], ctx);
    expect(texts(sameEmail.rules)).toEqual(["no biotech"]);
  });
});
