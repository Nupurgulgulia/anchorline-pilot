import { env, redact } from "./env";
import { q } from "./db";

// Fallback prices (used when the provider does not report cost). Standard-tier prices per 1M tokens for gemini-3.5-flash-lite (aistudio.google.com/docs/pricing, 14 Dec 2026).
const PRICE_IN = Number(process.env.GEMINI_PRICE_IN_PER_M ?? 0.3);
const PRICE_OUT = Number(process.env.GEMINI_PRICE_OUT_PER_M ?? 2.5);

export class GeminiUnavailable extends Error {}

/**
 * Call the Gemini model for structured JSON, directly or through OpenRouter (when
 * OPENROUTER_API_KEY is set). Retries 429/5xx with backoff; logs tokens and cost of every
 * call (success or failure) in ai_calls. Throws GeminiUnavailable when it gives up.
 */
export async function geminiJson<T>(args: { purpose: string; system: string; user: string; schema: object; maxOutputTokens?: number }): Promise<T> {
  const req = buildRequest(args);
  const model = req.model;
  let lastErr = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 45_000);
    try {
      const res = await fetch(req.url, {
        method: "POST", signal: ctrl.signal, cache: "no-store",
        headers: req.headers,
        body: JSON.stringify(req.body),
      });
      const text = await res.text();
      if (!res.ok) {
        lastErr = `HTTP ${res.status}: ${text.slice(0, 300)}`;
        await logCall(args.purpose, model, 0, 0, false, lastErr);
        if (res.status === 429 || res.status >= 500) {
          const retryAfter = Number(res.headers.get("retry-after")) || 0;
          await new Promise((r) => setTimeout(r, Math.max(retryAfter * 1000, 2000 * 2 ** attempt)));
          continue;
        }
        throw new GeminiUnavailable(redact(lastErr));
      }
      const parsedRes = req.parse(JSON.parse(text));
      if (parsedRes.error) {
        // OpenRouter can return 200 with an error body when the upstream provider fails.
        lastErr = parsedRes.error;
        await logCall(args.purpose, model, 0, 0, false, lastErr);
        await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
        continue;
      }
      const { out, inTok, outTok, costUsd } = parsedRes;
      try {
        const parsed = JSON.parse(stripFences(out)) as T;
        const missing = missingRequired(parsed, args.schema);
        if (missing) throw new Error(`reply does not match schema: ${missing}`);
        await logCall(args.purpose, model, inTok, outTok, true, undefined, costUsd);
        return parsed;
      } catch (pe) {
        lastErr = String((pe as Error)?.message ?? "").startsWith("reply does not match") ? String((pe as Error).message) : "unparseable JSON from model";
        await logCall(args.purpose, model, inTok, outTok, false, lastErr, costUsd);
      }
    } catch (e) {
      if (e instanceof GeminiUnavailable) throw e;
      lastErr = String((e as Error)?.message ?? e);
      await logCall(args.purpose, model, 0, 0, false, lastErr).catch(() => {});
      await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  throw new GeminiUnavailable(redact(lastErr));
}

type Parsed = { out: string; inTok: number; outTok: number; costUsd?: number; error?: string };

type AiRequest = { model: string; url: string; headers: Record<string, string>; body: unknown; parse(json: any): Parsed };

function buildRequest(args: { system: string; user: string; schema: object; maxOutputTokens?: number }): AiRequest {
  const base = env.geminiModel;
  if (env.aiProvider === "openrouter") {
    const model = base.includes("/") ? base : `google/${base}`;
    return {
      model,
      url: "https://openrouter.ai/api/v1/chat/completions",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.openrouterKey}`, "X-Title": "Anchorline pilot" },
      body: {
        model,
        messages: [{ role: "system", content: args.system }, { role: "user", content: args.user }],
        temperature: 0,
        max_tokens: args.maxOutputTokens ?? 4096,
        response_format: { type: "json_schema", json_schema: { name: "result", strict: true, schema: strictSchema(args.schema) } },
        // Only route to providers that honour the JSON schema. The model itself is fixed (no "models" fallback list).
        provider: { require_parameters: true, allow_fallbacks: true },
        usage: { include: true },
      },
      parse(json: any): Parsed {
        if (json.error) return { out: "", inTok: 0, outTok: 0, error: `provider error: ${String(json.error.message ?? json.error).slice(0, 300)}` };
        const u = json.usage ?? {};
        const content = json.choices?.[0]?.message?.content;
        const out = typeof content === "string" ? content : Array.isArray(content) ? content.map((p: any) => p.text ?? "").join("") : "";
        return { out, inTok: u.prompt_tokens ?? 0, outTok: u.completion_tokens ?? 0, costUsd: typeof u.cost === "number" ? u.cost : undefined };
      },
    };
  }
  return {
    model: base,
    url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(base)}:generateContent`,
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.geminiKey },
    body: {
      systemInstruction: { parts: [{ text: args.system }] },
      contents: [{ role: "user", parts: [{ text: args.user }] }],
      generationConfig: { temperature: 0, responseMimeType: "application/json", responseJsonSchema: args.schema, maxOutputTokens: args.maxOutputTokens ?? 4096 },
    },
    parse(json: any): Parsed {
      const usage = json.usageMetadata ?? {};
      const out = json.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
      return { out, inTok: usage.promptTokenCount ?? 0, outTok: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) };
    },
  };
}

/** Copy of a JSON schema with additionalProperties:false on every object (needed for strict mode). */
export function strictSchema(s: any): any {
  if (Array.isArray(s)) return s.map(strictSchema);
  if (!s || typeof s !== "object") return s;
  const out: any = {};
  for (const [k, v] of Object.entries(s)) out[k] = k === "enum" ? v : strictSchema(v);
  if (out.type === "object" && out.properties && out.additionalProperties === undefined) out.additionalProperties = false;
  return out;
}

/** Returns a description of the first missing required field (top level and array items), or null. */
export function missingRequired(value: any, schema: any, path = "$"): string | null {
  if (!schema || typeof schema !== "object") return null;
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return `${path} is not an object`;
    for (const k of schema.required ?? []) if (!(k in value)) return `${path}.${k} missing`;
    for (const [k, sub] of Object.entries(schema.properties ?? {})) {
      if (k in value) { const m = missingRequired(value[k], sub, `${path}.${k}`); if (m) return m; }
    }
  } else if (schema.type === "array") {
    if (!Array.isArray(value)) return `${path} is not an array`;
    for (let i = 0; i < value.length; i++) { const m = missingRequired(value[i], schema.items, `${path}[${i}]`); if (m) return m; }
  } else if (schema.type === "boolean" && typeof value !== "boolean") return `${path} is not true/false`;
  else if ((schema.type === "integer" || schema.type === "number") && typeof value !== "number") return `${path} is not a number`;
  else if (schema.type === "string" && typeof value !== "string") return `${path} is not text`;
  if (schema.enum && !schema.enum.includes(value)) return `${path} has a value outside the allowed list`;
  return null;
}

export function stripFences(s: string): string {
  return s.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
}

async function logCall(purpose: string, model: string, inTok: number, outTok: number, ok: boolean, error?: string, reportedCost?: number) {
  const computed = (inTok * PRICE_IN + outTok * PRICE_OUT) / 1_000_000;
  const cost = reportedCost && reportedCost > 0 ? reportedCost : computed;
  await q(`INSERT INTO ai_calls (purpose, model, input_tokens, output_tokens, cost_usd, ok, error) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [purpose, model, inTok, outTok, cost, ok, error ? redact(error).slice(0, 500) : null]).catch(() => {});
}
