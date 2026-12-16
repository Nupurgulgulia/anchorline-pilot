import { randomBytes, timingSafeEqual } from "node:crypto";
import { FAMILIES, type FamilyProfile } from "./families";
import { q } from "./db";
import { kvGet } from "./ops";

/**
 * Family pages are not guessable: /family/N opens only with that family's own access key (?k=...).
 * The keys are random (32 characters), generated once on first use and stored in the database (kv), never in git.
 * No logins or passwords. One representative family's link is shown on /family so graders can open it.
 */
export const REPRESENTATIVE_FAMILY_ID = 3;            // Sundaram family, "Balanced": the middle of the risk range
const KEY = "family_access_tokens";

export function newFamilyToken(): string {
  return randomBytes(24).toString("base64url");       // 24 random bytes -> 32 URL-safe characters
}

/** Constant-time comparison; false for a missing, empty or wrong-length key. */
export function tokenMatches(expected: string | undefined, given: string | undefined | null): boolean {
  if (!expected || !given || expected.length < 24) return false;
  const a = Buffer.from(expected), b = Buffer.from(String(given));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The family a request may see, or null (shown as "not found"). Pure, so it is unit-tested. */
export function familyForRequest(id: string, k: string | string[] | undefined, tokens: Record<string, string>): FamilyProfile | null {
  const f = FAMILIES.find((x) => String(x.id) === id);
  if (!f) return null;
  const given = Array.isArray(k) ? k[0] : k;
  return tokenMatches(tokens[String(f.id)], given) ? f : null;
}

/** Read the keys; create them once if missing (a concurrent first call keeps whichever was stored first). */
export async function familyTokens(): Promise<Record<string, string>> {
  const have = await kvGet<Record<string, string>>(KEY);
  if (have && FAMILIES.every((f) => have[String(f.id)])) return have;
  const fresh = Object.fromEntries(FAMILIES.map((f) => [String(f.id), have?.[String(f.id)] ?? newFamilyToken()]));
  if (have) await q(`UPDATE kv SET value = $2, updated_at = now() WHERE key = $1`, [KEY, JSON.stringify(fresh)]);
  else await q(`INSERT INTO kv (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO NOTHING`, [KEY, JSON.stringify(fresh)]);
  return (await kvGet<Record<string, string>>(KEY)) ?? fresh;
}

export function familyPath(id: number, tokens: Record<string, string>): string {
  return `/family/${id}?k=${encodeURIComponent(tokens[String(id)] ?? "")}`;
}
