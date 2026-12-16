import { describe, it, expect } from "vitest";
import { newsHref } from "../lib/links";

describe("news links", () => {
  it("keeps real article URLs that a shape-guess used to reject", () => {
    expect(newsHref("https://www.reuters.com/markets/boeing-orders", "Boeing wins orders", true)).toBe("https://www.reuters.com/markets/boeing-orders");
    expect(newsHref("https://www.benzinga.com/news/26/12/12345678/boeing", "Boeing wins orders", true)).toBe("https://www.benzinga.com/news/26/12/12345678/boeing");
  });
  it("uses the stored URL when the link was never checked", () => {
    expect(newsHref("https://www.reuters.com/markets/boeing-orders", "Boeing wins orders", null)).toBe("https://www.reuters.com/markets/boeing-orders");
    expect(newsHref("https://www.benzinga.com/news/26/12/12345678/boeing", "Boeing wins orders")).toBe("https://www.benzinga.com/news/26/12/12345678/boeing");
  });
  it("uses the stored URL for every link that opened, SEC filings included", () => {
    const sec = "https://www.sec.gov/Archives/edgar/data/879407/000087940726000086/arwr-202612148kex991.htm";
    expect(newsHref(sec, "Arrowhead sells voucher", true)).toBe(sec);
  });
  it("falls back to a headline search only when the stored URL failed to open", () => {
    const href = newsHref("https://www.reuters.com/markets/boeing-orders", "Boeing wins orders", false)!;
    expect(href).toMatch(/^https:\/\/www\.google\.com\/search\?q=/);
    expect(decodeURIComponent(href)).toContain('"Boeing wins orders" site:reuters.com');
  });
  it("with no headline to search for, keeps the stored URL; with no URL at all, no link", () => {
    expect(newsHref("https://www.reuters.com/markets/boeing-orders", null, false)).toBe("https://www.reuters.com/markets/boeing-orders");
    expect(newsHref(null, null, null)).toBeNull();
  });
});
