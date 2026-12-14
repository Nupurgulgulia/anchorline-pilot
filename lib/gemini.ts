import { env, redact } from "./env";
import { q } from "./db";

// Standard-tier prices per 1M tokens for gemini-3.5-flash-lite (aistudio.google.com/docs/pricing, 14 Dec 2026).
const PRICE_IN = Number(process.env.GEMINI_PRICE_IN_PER_M ?? 0.3);
const PRICE_OUT = Number(process.env.GEMINI_PRICE_OUT_PER_M ?? 2.5);

export class GeminiUnavailable extends Error {}

/**
 * Call Gemini for structured JSON. Retries 429/5xx with backoff; logs tokens and cost of
 * every call (success or failure) in ai_calls. Throws GeminiUnavailable when it gives up.
 */
export async function geminiJson<T>(args: { purpose: string; system: string; user: string; schema: object; maxOutputTokens?: number }): Promise<T> {
  const model = env.geminiModel;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    systemInstruction: { parts: [{ text: args.system }] },
    contents: [{ role: "user", parts: [{ text: args.user }] }],
    generationConfig: {
      temperature: 0,
      responseMimeType: "application/json",
      responseJsonSchema: args.schema,
      maxOutputTokens: args.maxOutputTokens ?? 4096,
    },
  };
  let lastErr = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 45_000);
    try {
      const res = await fetch(url, {
        method: "POST", signal: ctrl.signal, cache: "no-store",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.geminiKey },
        body: JSON.stringify(body),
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
        throw new GeminiUnavailable(lastErr);
      }
      const json = JSON.parse(text);
      const usage = json.usageMetadata ?? {};
      const inTok = usage.promptTokenCount ?? 0;
      const outTok = (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);
      const out = json.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
      try {
        const parsed = JSON.parse(out) as T;
        await logCall(args.purpose, model, inTok, outTok, true);
        return parsed;
      } catch {
        lastErr = "unparseable JSON from model";
        await logCall(args.purpose, model, inTok, outTok, false, lastErr);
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

async function logCall(purpose: string, model: string, inTok: number, outTok: number, ok: boolean, error?: string) {
  const cost = (inTok * PRICE_IN + outTok * PRICE_OUT) / 1_000_000;
  await q(`INSERT INTO ai_calls (purpose, model, input_tokens, output_tokens, cost_usd, ok, error) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [purpose, model, inTok, outTok, cost, ok, error ? redact(error).slice(0, 500) : null]).catch(() => {});
}
