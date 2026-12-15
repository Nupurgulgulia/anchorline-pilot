import { describe, it, expect, afterEach } from "vitest";
import { env } from "@/lib/env";
import { stripFences } from "@/lib/gemini";

describe("AI provider selection", () => {
  const saved = process.env.OPENROUTER_API_KEY;
  afterEach(() => { if (saved === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = saved; });
  it("uses OpenRouter only when its key is set", () => {
    delete process.env.OPENROUTER_API_KEY;
    expect(env.aiProvider).toBe("gemini");
    process.env.OPENROUTER_API_KEY = "test-key-value";
    expect(env.aiProvider).toBe("openrouter");
  });
  it("strips code fences around JSON", () => {
    expect(JSON.parse(stripFences('```json\n{"a":1}\n```'))).toEqual({ a: 1 });
    expect(JSON.parse(stripFences('{"a":2}'))).toEqual({ a: 2 });
  });
});

import { missingRequired, strictSchema } from "@/lib/gemini";
describe("AI reply shape checks", () => {
  const schema = { type: "object", properties: { readings: { type: "array", items: { type: "object", properties: { a: { type: "boolean" }, d: { type: "string", enum: ["x", "y"] } }, required: ["a", "d"] } } }, required: ["readings"] };
  it("accepts a matching reply", () => expect(missingRequired({ readings: [{ a: true, d: "x" }] }, schema)).toBeNull());
  it("rejects a missing top-level field", () => expect(missingRequired({ result: [] }, schema)).toMatch(/readings missing/));
  it("rejects wrong item types and values", () => {
    expect(missingRequired({ readings: [{ a: "yes", d: "x" }] }, schema)).toMatch(/not true\/false/);
    expect(missingRequired({ readings: [{ a: true, d: "z" }] }, schema)).toMatch(/outside the allowed list/);
    expect(missingRequired({ readings: [{ d: "x" }] }, schema)).toMatch(/a missing/);
  });
  it("adds additionalProperties:false to every object for strict mode", () => {
    const s = strictSchema(schema);
    expect(s.additionalProperties).toBe(false);
    expect(s.properties.readings.items.additionalProperties).toBe(false);
    expect(s.properties.readings.items.properties.d.enum).toEqual(["x", "y"]);
  });
});

import { vi } from "vitest";
vi.mock("@/lib/gemini", async (orig) => {
  const real: any = await orig();
  return { ...real, geminiJson: vi.fn(async () => ({ readings: [
    { news_id: 101, symbol: "acme", event_type: "takeover", direction: "positive", materiality: 5, is_new: true, conf_named: true, conf_happened: true, conf_number: true, conf_main: true, quote: "agreed to be acquired", reason: "r" },
    { news_id: 999, symbol: "ACME", event_type: "takeover", direction: "positive", materiality: 5, is_new: true, conf_named: true, conf_happened: true, conf_number: true, conf_main: true, quote: "x", reason: "r" },
    { news_id: 101, symbol: "XYZ", event_type: "takeover", direction: "positive", materiality: 5, is_new: true, conf_named: true, conf_happened: true, conf_number: true, conf_main: true, quote: "x", reason: "r" },
  ] })) };
});
describe("reader with database ids", () => {
  it("matches bigint ids that arrive as text, and still drops unasked ids and invented stocks", async () => {
    const { readNewsBatch } = await import("@/lib/reader");
    const m = await readNewsBatch([{ id: "101" as unknown as number, source: "benzinga", headline: "h", body: "b", symbols: ["ACME"], published_at: "" }]);
    expect(m.get(101)?.map((r) => r.symbol)).toEqual(["ACME"]);
    expect(m.size).toBe(1);
  });
});

import { splitAddresses } from "@/lib/env";
describe("address lists in settings", () => {
  it("splits, lower-cases, de-duplicates and drops junk", () => {
    expect(splitAddresses(" squad_1@pg27.mesaschool.co, Nupur@RGGindia.in; nupur@rggindia.in ,, not-an-email "))
      .toEqual(["squad_1@pg27.mesaschool.co", "nupur@rggindia.in"]);
  });
});

import { maskEmail } from "@/lib/dashboard";
describe("addresses on public dashboards", () => {
  it("are partly hidden", () => {
    expect(maskEmail("nupur@rggindia.in")).toBe("nu***@rggindia.in");
    expect(maskEmail("squad_1@pg27.mesaschool.co")).toBe("sq***@pg27.mesaschool.co");
  });
});
