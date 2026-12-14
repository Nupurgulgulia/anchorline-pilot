import { neon, NeonQueryFunction } from "@neondatabase/serverless";
import { env } from "./env";

let client: NeonQueryFunction<false, false> | null = null;

/** Tagged-template SQL over Neon's HTTP driver (no long-lived connections to leak). */
export function sql(): NeonQueryFunction<false, false> {
  if (!client) client = neon(env.databaseUrl);
  return client;
}

/** Run a query with a few retries: Neon may be waking from scale-to-zero. */
export async function q<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const rows = await sql().query(text, params);
      return rows as T[];
    } catch (e) {
      lastErr = e;
      const msg = String((e as Error)?.message ?? e);
      // Do not retry real SQL errors (syntax, constraint); retry network/wake-up errors.
      if (/violates|syntax|does not exist|invalid input|duplicate key/i.test(msg)) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
  throw lastErr;
}

export async function one<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await q<T>(text, params);
  return rows[0] ?? null;
}
