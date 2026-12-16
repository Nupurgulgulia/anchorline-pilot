import { describe, it, expect } from "vitest";
import { familyForRequest, familyPath, newFamilyToken, tokenMatches, REPRESENTATIVE_FAMILY_ID } from "@/lib/familyAccess";

const tokens: Record<string, string> = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [String(i + 1), newFamilyToken()]));

describe("family page access keys", () => {
  it("keys are random, URL-safe and at least 24 characters", () => {
    const a = newFamilyToken(), b = newFamilyToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(24);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  for (const id of ["3", "11"]) {
    it(`family ${id}: no key -> not found; wrong key -> not found; right key -> that family`, () => {
      expect(familyForRequest(id, undefined, tokens)).toBeNull();
      expect(familyForRequest(id, "", tokens)).toBeNull();
      expect(familyForRequest(id, "x".repeat(32), tokens)).toBeNull();
      const other = id === "3" ? "11" : "3";
      expect(familyForRequest(id, tokens[other], tokens)).toBeNull();          // another family's key does not open it
      expect(familyForRequest(id, tokens[id], tokens)?.id).toBe(Number(id));
      expect(familyForRequest(id, [tokens[id]], tokens)?.id).toBe(Number(id));
    });
  }

  it("unknown family or missing stored keys -> not found", () => {
    expect(familyForRequest("99", tokens["3"], tokens)).toBeNull();
    expect(familyForRequest("3", tokens["3"], {})).toBeNull();
    expect(tokenMatches("short", "short")).toBe(false);
  });

  it("the representative link carries its own key", () => {
    expect(familyPath(REPRESENTATIVE_FAMILY_ID, tokens)).toBe(`/family/3?k=${tokens["3"]}`);
  });
});
