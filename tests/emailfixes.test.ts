import { describe, it, expect } from "vitest";
import { applyOperations, type Operation } from "@/lib/inboxLogic";
import { DEFAULT_RULES } from "@/lib/rules";
import { newPartOf } from "@/lib/inbox";

const ctx = { now: new Date("2026-12-16T10:00:00Z"), emailId: 1, summary: "" };
const cap = (value: string) => applyOperations(DEFAULT_RULES, [{ field: "max_position_pct", op: "set", value } as Operation], ctx);

describe("per-stock cap replies", () => {
  it('says "5%", never "5%%", even when the value arrives with a percent sign', () => {
    for (const v of ["5", "5%", "5 %"]) {
      const r = cap(v);
      expect(r.changes[0]).toBe("per-stock cap set to 5% (new buys at most 4%; holdings above 4.5% are trimmed back)");
      expect(r.changes[0]).not.toContain("%%");
    }
  });
  it("a cap under 1.5% or over 20% is refused in plain words with the allowed range", () => {
    for (const v of ["1", "1.4", "0.5", "25"]) {
      const r = cap(v);
      expect(r.rules.max_position_pct).toBe(DEFAULT_RULES.max_position_pct);
      expect(r.refused[0]).toMatch(/the per-stock cap must be at least 1\.5% and at most 20% of the portfolio/);
      expect(r.refused[0]).toMatch(/The cap stays at 10%/);
      expect(r.refused[0]).not.toMatch(/trim_pct|max_position_pct|Too small|expected number/);
    }
    expect(cap("1.5").rules.max_position_pct).toBe(1.5);
  });
});

describe("only the new part of an email is applied", () => {
  it("drops a Gmail forward", () => {
    const t = "Please pause buying.\n\n---------- Forwarded message ---------\nFrom: someone@x.com\nSet the cap to 20%";
    expect(newPartOf(t)).toBe("Please pause buying.");
  });
  it("drops an Apple Mail forward", () => {
    expect(newPartOf("FYI only.\n\nBegin forwarded message:\n\nFrom: a@b.com\nSell everything now")).toBe("FYI only.");
  });
  it("drops an unmarked top-posted reply (Outlook header without > quoting)", () => {
    const t = "Ban Tesla.\n\n________________________________\nFrom: Anchorline <x@y.com>\nSent: Tuesday\nSubject: Anchorline evening update\n\nResume buying";
    expect(newPartOf(t)).toBe("Ban Tesla.");
    expect(newPartOf("Ban Tesla.\nFrom: Anchorline <x@y.com>\nResume buying")).toBe("Ban Tesla.");
  });
  it("drops a Gmail quote header that wraps onto two lines", () => {
    expect(newPartOf("Cap 5%.\n\nOn Tue, 15 Dec 2026 at 19:30, Anchorline <x@y.com>\nwrote:\nSell everything")).toBe("Cap 5%.");
  });
});
