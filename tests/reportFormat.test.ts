import { describe, it, expect } from "vitest";
import { reportSubject, reportHtml, reportText, verdictLine, oneSentence, sellReasonWords, learnedLine, isQuiet, type ReportData } from "../lib/reportFormat";
import { alertSubject } from "../lib/mail";

const base: ReportData = {
  kind: "daily", dateLabel: "16 Dec", sinceLabel: "15 Dec, 19:30", dryRun: false, equity: 99436, dayPct: 0.27, sincePct: -0.56, spyPct: -2.33,
  cash: 46584, cashPct: 46.8, completed: 5, completedTarget: 20,
  bought: [
    { symbol: "NET", shares: 18, price: 325.915556, why: "Cloudflare secured an $8.6 billion deal. This changes the company value. Score 0.47 (sec_8k + benzinga).", href: "https://www.sec.gov/a/net8k12142026exhibit991.htm" },
    { symbol: "FHB", shares: 280, price: 21.17, why: "First Hawaiian got approval <for> its deal.", href: null },
  ],
  sold: [{ symbol: "NET", pnlUsd: 353, pnlPct: 6.01, reason: "target" }, { symbol: "ORKA", pnlUsd: -195, pnlPct: -3.27, reason: "stop" }],
  open: [{ symbol: "BA", shares: 39, pnlPct: -1.05, sellBy: "2026-12-16" }],
  rulesVersion: 3, ruleChanges: [], emails: [],
  learned: [{ kind: "source", key: "sec_8k", oldValue: 0.471, newValue: 0.526 }],
  candidates: Array.from({ length: 7 }, (_, i) => ({ symbol: `C${i}`, score: 0.5, why: "Good news. More detail.", href: `https://example.com/story-number-${i}-long-slug`, lowTrust: false })),
  activity: { itemsRead: 50, scored: 20, best: 0.28, bar: 0.3, aiDown: false },
  stopLossPct: 3, takeProfitPct: 6, dashboardUrl: "https://example.vercel.app",
};
const quiet: ReportData = { ...base, bought: [], sold: [], learned: [], ruleChanges: [], emails: [], dayPct: 0.01 };

describe("report subject", () => {
  it("reads like a person wrote it", () => {
    const s = reportSubject(base);
    expect(s).toBe("Anchorline evening update, 16 Dec — up 0.3%, two stocks bought and two sold");
    expect(s).not.toMatch(/[[\]:]|test/i);
  });
  it("quiet day wording only when nothing at all happened", () => {
    expect(reportSubject(quiet)).toBe("Anchorline evening update, 16 Dec — a quiet day, nothing bought or sold");
    expect(isQuiet({ ...quiet, learned: base.learned })).toBe(false);
    expect(reportSubject({ ...quiet, learned: base.learned })).not.toMatch(/quiet/);
  });
  it("closing report is the end-of-week update", () => {
    expect(reportSubject({ ...base, kind: "closing", bought: [], sold: [base.sold[0]] })).toBe("Anchorline end-of-week update, 16 Dec — up 0.3%, one stock sold");
  });
});

describe("report body", () => {
  const html = reportHtml(base);
  it("has the verdict line", () => {
    expect(verdictLine(base)).toBe("Up 0.27% today, 2 stocks bought, 2 sold, cash 47%");
    expect(html).toContain("Up 0.27% today, 2 stocks bought, 2 sold, cash 47%");
  });
  it("shows the four summary boxes and completed trades as 'x of 20'", () => {
    for (const t of ["Portfolio value", "Since start", "S&amp;P 500 -2.33%", "Cash", "5 of 20"]) expect(html).toContain(t);
  });
  it("uses inline styles only, a 640px max width, and no raw URLs as text", () => {
    expect(html).not.toMatch(/<style|class=/);
    expect(html).toContain("max-width:640px");
    const visible = html.replace(/<[^>]+>/g, " ");
    expect(visible).not.toMatch(/https?:\/\//);
  });
  it("prices to the cent, short reasons, escaped text", () => {
    expect(html).toContain("$325.92");
    expect(html).not.toContain("Score 0.47");
    expect(html).toContain("&lt;for&gt;");
  });
  it("colours gains green and losses red, with plain reasons", () => {
    expect(html).toMatch(/color:#12804a[^>]*>\+\$353 \(\+6\.01%\)/);
    expect(html).toMatch(/color:#c0392b[^>]*>-\$195 \(-3\.27%\)/);
    expect(html).toContain("hit the 6% profit target");
  });
  it("at most five candidates, each with a Read link", () => {
    expect(html).toContain(">C4<");
    expect(html).not.toContain(">C5<");
  });
  it("no QUIET DAY unless nothing happened", () => {
    expect(html).not.toMatch(/quiet day/i);
    expect(reportText(base)).not.toMatch(/quiet day/i);
    expect(reportHtml(quiet)).toMatch(/A quiet day/);
  });
  it("empty sections say so in grey", () => {
    const h = reportHtml(quiet);
    expect(h).toContain("Nothing bought");
    expect(h).toContain("Nothing sold");
    expect(h).toContain("No changes.");
    expect(h).toContain("Nothing changed");
  });
  it("footer has the dashboard and the disclaimer", () => {
    expect(html).toContain('href="https://example.vercel.app"');
    expect(html).toContain("Paper trading only. Not investment advice.");
  });
});

describe("helpers", () => {
  it("oneSentence trims the score tail and keeps the first sentence", () => {
    expect(oneSentence("Big deal signed. It matters. Score 0.47 (sec_8k).")).toBe("Big deal signed.");
  });
  it("sell reasons in plain words", () => {
    expect(sellReasonWords("stop", 3, 6)).toMatch(/stop-loss \(set 3% below the order price\)/);
    expect(sellReasonWords("time", 3, 6)).toBe("reached the end of its holding time");
  });
  it("learned lines", () => {
    expect(learnedLine(base.learned[0])).toBe("Trust in SEC company filings rose from 0.47 to 0.53");
    expect(learnedLine({ kind: "event", key: "contract", oldValue: 1, newValue: 1.083 })).toBe("Weight given to contract news rose from 1.00 to 1.08");
  });
  it("alert subjects: no brackets, always Anchorline", () => {
    expect(alertSubject("[Anchorline alert] A scheduled run had failures")).toBe("Anchorline needs a look — a scheduled run had failures");
    expect(alertSubject("Anchorline news feed is down")).toBe("Anchorline news feed is down");
  });
});
