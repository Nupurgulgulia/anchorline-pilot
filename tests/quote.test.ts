import { describe, it, expect } from "vitest";
import { quoteFound, decodeEntities } from "@/lib/scoring";
import { stripHtml } from "@/lib/news";

describe("quote check: formatting differences match", () => {
  it("hex HTML entities in SEC text (the CTGO case): &#x2013; dash", () => {
    const article = "Contango expects 65,000&#x2013;70,000 oz of attributable gold production in 2027 at all-in-sustaining costs";
    expect(quoteFound("Contango expects 65,000–70,000 oz of attributable gold production in 2027", article)).toBe(true);
  });
  it("hex and decimal apostrophes and non-breaking spaces (&#x2019; &#8217; &#xa0;)", () => {
    expect(quoteFound("the Company’s Chief Executive Officer said", "the Company&#x2019;s Chief&#xa0;Executive Officer said")).toBe(true);
    expect(quoteFound("the Company's Chief Executive Officer said", "the Company&#8217;s Chief Executive Officer said")).toBe(true);
  });
  it("named entities (&ldquo; &rdquo; &mdash; &amp;)", () => {
    expect(quoteFound('signed a "definitive agreement" with Smith & Co', "signed a &ldquo;definitive agreement&rdquo; with Smith &amp; Co")).toBe(true);
  });
  it("odd quotes: single vs double vs curly (the BPC case)", () => {
    expect(quoteFound("under the new ticker symbol 'BPCFF' starting December 14", 'under the new ticker symbol "BPCFF" starting December 14')).toBe(true);
    expect(quoteFound("under the new ticker symbol “BPCFF” starting", "under the new ticker symbol 'BPCFF' starting")).toBe(true);
  });
  it("dash styles: hyphen, en, em, minus, non-breaking hyphen", () => {
    for (const d of ["-", "–", "—", "−", "‑", "‐"]) expect(quoteFound("a first-in-class therapy for adults", `a first${d}in${d}class therapy for adults`)).toBe(true);
  });
  it("extra spaces and line breaks", () => {
    expect(quoteFound("today announced that it has received approval", "today   announced that\n it has\r\n received\tapproval")).toBe(true);
  });
  it("table separators and box-drawing characters", () => {
    expect(quoteFound("Revenue 1,234 million up 38%", "Revenue | 1,234 million │ up 38%")).toBe(true);
  });
  it("invisible characters (zero-width space, soft hyphen) and the ellipsis character", () => {
    expect(quoteFound("approval from the Federal Communications Commission", "approval from the Fed­eral Commu​nications Commission")).toBe(true);
    expect(quoteFound("results were strong... and growing", "results were strong… and growing")).toBe(true);
  });
  it("stored filing text is decoded at ingestion, not blanked", () => {
    expect(stripHtml("<p>Company&#x2019;s 65,000&#x2013;70,000&#8212;oz</p>")).toBe("Company’s 65,000–70,000—oz");
    expect(decodeEntities("&#x201c;AISC&#x201d; &unknownx; &#0;")).toBe("“AISC” &unknownx; &#0;");
  });
});

describe("quote check: the rule is not loosened (real rejections stay rejected)", () => {
  it("a skipped bracket (IEP): quote must still be word for word", () => {
    const article = 'CVR Energy, Inc. (NYSE: CVI) ("CVR Energy") today announced the completion of its previously announced acquisition';
    expect(quoteFound("CVR Energy, Inc. today announced the completion of its previously announced acquisition", article)).toBe(false);
  });
  it("a changed word (BRBS): 'announced' is not 'Announce'", () => {
    const article = "Blue Ridge Bankshares, Inc. Announce Receipt of Shareholder and Regulatory Approvals for Proposed Merger";
    expect(quoteFound("Blue Ridge Bankshares, Inc. announced receipt of shareholder and regulatory approvals", article)).toBe(false);
  });
  it("an ellipsis that skips words (MIRA) and a too-short quote (DAVE)", () => {
    expect(quoteFound("sold an aggregate of 9,254,811 shares of its common stock... at a weighted average price", "sold an aggregate of 9,254,811 shares of its common stock, par value $0.0001 per share, at a weighted average price")).toBe(false);
    expect(quoteFound("Dave Inc. (", "Dave Inc. (NASDAQ: DAVE)")).toBe(false);
  });
});
