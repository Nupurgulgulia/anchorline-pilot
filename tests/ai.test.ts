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
