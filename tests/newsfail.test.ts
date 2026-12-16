import { describe, it, expect } from "vitest";
import { newsSourceLine, NEWS_FAIL_ALERT_AFTER } from "@/lib/ops";
import { isTransientSecError } from "@/lib/news";

describe("one slow news source does not alert", () => {
  it("first and second failures in a row are logged without FAILED (no alert)", () => {
    for (const n of [1, 2]) {
      const l = newsSourceLine("news:sec8k", n, "AbortError: This operation was aborted");
      expect(l).not.toMatch(/ FAILED:/);
      expect(l).toMatch(new RegExp(`${n} of ${NEWS_FAIL_ALERT_AFTER} in a row`));
    }
  });
  it(`the ${NEWS_FAIL_ALERT_AFTER}rd failure in a row is a FAILED line (alerts)`, () => {
    expect(newsSourceLine("news:sec8k", 3, "AbortError: This operation was aborted")).toBe("news:sec8k FAILED: 3 runs in a row: AbortError: This operation was aborted");
  });
});

describe("SEC errors retried once", () => {
  it("timeouts, rate limits and server errors are retried", () => {
    const abort = Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
    expect(isTransientSecError(abort)).toBe(true);
    expect(isTransientSecError(new Error("SEC 429 https://www.sec.gov/x"))).toBe(true);
    expect(isTransientSecError(new Error("SEC 503 https://www.sec.gov/x"))).toBe(true);
    expect(isTransientSecError(new TypeError("fetch failed"))).toBe(true);
  });
  it("a 404 or 403 is not retried", () => {
    expect(isTransientSecError(new Error("SEC 404 https://www.sec.gov/x"))).toBe(false);
    expect(isTransientSecError(new Error("SEC 403 https://www.sec.gov/x"))).toBe(false);
  });
});
