import { describe, it, expect, vi, beforeEach } from "vitest";

// Every report the brief requires (the 7:30 pm daily report and the closing report) must reach
// BOTH configured addresses: Karthik's squad mailbox and the team's own address.
const { SQUAD, TEAM, sent } = vi.hoisted(() => ({
  SQUAD: "squad_1@pg27.mesaschool.co",
  TEAM: "nupur@rggindia.in",
  sent: [] as { to: string | string[]; subject: string }[],
}));

vi.mock("../lib/env", () => ({ env: { reportRecipients: [SQUAD, TEAM] } }));
vi.mock("../lib/mail", () => ({ sendMail: vi.fn(async (a: { to: string | string[]; subject: string }) => { sent.push(a); return {}; }) }));
vi.mock("../lib/db", () => ({
  one: vi.fn(async () => ({ t: "2026-12-15 14:00:00+00" })),
  q: vi.fn(async () => []),
}));
vi.mock("../lib/alpaca", () => ({ alpaca: {
  account: vi.fn(async () => ({ equity: "100000", cash: "50000", last_equity: "100000" })),
  positions: vi.fn(async () => []),
} }));
vi.mock("../lib/market", () => ({ getSessions: vi.fn(async () => []), latestPrices: vi.fn(async () => ({})) }));
vi.mock("../lib/reportFormat", () => ({
  reportHtml: () => "<p>report</p>", reportText: () => "report",
  reportSubject: () => "Anchorline evening update, 17 Dec",
}));

import { sendReport } from "../lib/report";
import { DEFAULT_RULES } from "../lib/rules";

const base = { rulesVersion: 3, now: new Date("2026-12-17T14:00:00Z"), aiHealthy: true };

describe("report recipients", () => {
  beforeEach(() => { sent.length = 0; });

  it("the daily 7:30 pm report goes to both addresses", async () => {
    const r = await sendReport({ ...base, rules: DEFAULT_RULES, kind: "daily" });
    expect(sent).toHaveLength(1);
    expect([...sent[0].to].sort()).toEqual([TEAM, SQUAD].sort());
    expect(r.to).toEqual(expect.arrayContaining([SQUAD, TEAM]));
  });

  it("the closing report after the last trading day goes to both addresses", async () => {
    await sendReport({ ...base, rules: DEFAULT_RULES, kind: "closing" });
    expect([...sent[0].to].sort()).toEqual([TEAM, SQUAD].sort());
  });

  it("an address Karthik adds by email is added, and neither configured address is ever dropped", async () => {
    await sendReport({ ...base, rules: { ...DEFAULT_RULES, report_to: ["Extra@Example.com", SQUAD] }, kind: "daily" });
    expect([...sent[0].to].sort()).toEqual(["extra@example.com", TEAM, SQUAD].sort());
  });

  it("a test send reaches only the one named configured address, and never an outside address", async () => {
    await sendReport({ ...base, rules: DEFAULT_RULES, kind: "daily", onlyTo: TEAM });
    expect(sent[0].to).toEqual([TEAM]);
    await expect(sendReport({ ...base, rules: DEFAULT_RULES, kind: "daily", onlyTo: "someone@else.com" })).rejects.toThrow();
    expect(sent).toHaveLength(1);
  });
});
