import { describe, it, expect } from "vitest";
import { isArticleUrl } from "../app/ui";

describe("isArticleUrl", () => {
  it("rejects index and category pages", () => {
    expect(isArticleUrl("https://www.prnewswire.com/news-releases/financial-services-latest-news/contracts-list/")).toBe(false);
    expect(isArticleUrl("https://www.businesswire.com/newsroom/industry/energy")).toBe(false);
    expect(isArticleUrl("https://example.com/")).toBe(false);
    expect(isArticleUrl(null)).toBe(false);
  });
  it("accepts real articles and filings", () => {
    expect(isArticleUrl("https://www.morningstar.com/news/globe-newswire/9895140/kratos-receives-approximately-200-million-in-funding")).toBe(true);
    expect(isArticleUrl("https://www.sec.gov/Archives/edgar/data/879407/000087940726000086/arwr-202612148kex991.htm")).toBe(true);
    expect(isArticleUrl("https://pluang.com/en/news-feed/oruka-therapeutics-hasil-positif-minggu-ke-52-psoriasis")).toBe(true);
  });
});
