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
