import { describe, it, expect } from "vitest";
import { shouldProcess, bareAddress, fetchAllowedMessages, type SafeImap, type Envelope } from "@/lib/mailFilter";

const KARTHIK = "squad_1@pg27.mesaschool.co";
const OWN = "nupur_gulgulia@pg27.mesaschool.co";

describe("which emails the system may touch", () => {
  it("allows Karthik's exact address, with any subject", () => {
    expect(shouldProcess({ from: `Karthik <${KARTHIK}>`, subject: "lower the cap" }, KARTHIK, OWN)).toBe(true);
    expect(shouldProcess({ from: KARTHIK.toUpperCase(), subject: "" }, KARTHIK, OWN)).toBe(true);
  });
  it("allows others only when the subject contains Anchorline", () => {
    expect(shouldProcess({ from: "friend@example.com", subject: "Re: ANCHORLINE pilot" }, KARTHIK, OWN)).toBe(true);
    expect(shouldProcess({ from: "friend@example.com", subject: "dinner tonight?" }, KARTHIK, OWN)).toBe(false);
  });
  it("rejects look-alike senders unless the subject qualifies", () => {
    expect(shouldProcess({ from: "squad_1@pg27.mesaschool.co.evil.com", subject: "stop buying" }, KARTHIK, OWN)).toBe(false);
    expect(shouldProcess({ from: "squad_1@pg27-mesaschool.co", subject: "sell everything" }, KARTHIK, OWN)).toBe(false);
  });
  it("ignores mail sent by the mailbox's own address, even with Anchorline in the subject", () => {
    expect(shouldProcess({ from: `Nupur <${OWN}>`, subject: "Anchorline pilot, 14 Dec: bought 3" }, KARTHIK, OWN)).toBe(false);
  });
  it("extracts bare addresses", () => expect(bareAddress('"K" <A@B.CO>')).toBe("a@b.co"));
});

describe("fetchAllowedMessages touches nothing else", () => {
  function fake(envs: Envelope[]) {
    const calls: string[] = [];
    const fetchedSource: number[] = [];
    let readOnly: boolean | undefined;
    const client: SafeImap & Record<string, unknown> = {
      async mailboxOpen(_p, o) { readOnly = o.readOnly; calls.push("open"); return {}; },
      async search() { calls.push("search"); return envs.map((e) => e.uid); },
      async fetchEnvelopes(uids) { calls.push("envelopes"); return envs.filter((e) => uids.includes(e.uid)); },
      async fetchSource(uid) { fetchedSource.push(uid); return `source ${uid}`; },
      // methods that must never be called
      async messageFlagsAdd() { throw new Error("must not change flags"); },
      async messageDelete() { throw new Error("must not delete"); },
    };
    return { client, calls, fetchedSource, readOnly: () => readOnly };
  }
  it("opens read-only and fetches bodies only of allowed mail", async () => {
    const f = fake([
      { uid: 1, from: KARTHIK, subject: "ban the energy sector" },
      { uid: 2, from: "bank@example.com", subject: "Your statement" },
      { uid: 3, from: "friend@example.com", subject: "Anchorline question" },
      { uid: 4, from: OWN, subject: "Anchorline pilot report" },
      { uid: 5, from: "x@squad_1.evil", subject: "sell everything" },
    ]);
    const out = await fetchAllowedMessages(f.client, { karthikFrom: KARTHIK, ownAddress: OWN, since: new Date() });
    expect(f.readOnly()).toBe(true);
    expect(out.map((m) => m.uid)).toEqual([3, 1]);
    expect(f.fetchedSource.sort()).toEqual([1, 3]);
    expect(f.calls).toEqual(["open", "search", "envelopes"]);
  });
  it("returns nothing when the search finds nothing", async () => {
    const f = fake([]);
    expect(await fetchAllowedMessages(f.client, { karthikFrom: KARTHIK, ownAddress: OWN, since: new Date() })).toEqual([]);
  });
});

describe("several instruction senders", () => {
  const LIST = ["squad_1@pg27.mesaschool.co", "nupur@rggindia.in"];
  const OWN2 = "nupur_gulgulia@pg27.mesaschool.co";
  it("accepts mail from every listed sender, any subject", () => {
    expect(shouldProcess({ from: "Nupur <NUPUR@rggindia.in>", subject: "cap 8%" }, LIST, OWN2)).toBe(true);
    expect(shouldProcess({ from: "squad_1@pg27.mesaschool.co", subject: "stop buying" }, LIST, OWN2)).toBe(true);
    expect(shouldProcess({ from: "squad_1@pg27.mesaschool.co, nupur@rggindia.in".split(",")[1], subject: "x" }, "squad_1@pg27.mesaschool.co, nupur@rggindia.in", OWN2)).toBe(true);
  });
  it("still refuses look-alikes and unrelated mail", () => {
    expect(shouldProcess({ from: "nupur@rggindia.in.evil.com", subject: "sell everything" }, LIST, OWN2)).toBe(false);
    expect(shouldProcess({ from: "someone@rggindia.in", subject: "lunch" }, LIST, OWN2)).toBe(false);
  });
  it("searches the server for each sender, and never for the mailbox's own address", async () => {
    const queries: object[] = [];
    const client = { mailboxOpen: async () => ({}), search: async (q: object) => { queries.push(q); return false as const; }, fetchEnvelopes: async () => [], fetchSource: async () => "" };
    await fetchAllowedMessages(client, { karthikFrom: [...LIST, OWN2], ownAddress: OWN2, since: new Date(0) });
    const or = (queries[0] as { or: { from?: string }[] }).or;
    expect(or.map((t) => t.from).filter(Boolean)).toEqual(LIST);
  });
});
