/**
 * Link to the news story. The stored URL is always used, unless the system actually checked it and it failed to open;
 * only then is a search for the exact headline offered instead. (Guessing from the URL's shape was wrong too often:
 * e.g. reuters.com/markets/boeing-orders is a real article.)
 */
export function newsHref(url: string | null | undefined, headline?: string | null, linkOk?: boolean | null): string | null {
  const stored = url && /^https?:\/\//i.test(url) ? url : null;
  if (stored && linkOk !== false) return stored;
  if (!headline) return stored;
  const host = (() => { try { return url ? new URL(url).hostname.replace(/^www\./, "") : ""; } catch { return ""; } })();
  return `https://www.google.com/search?q=${encodeURIComponent(`"${headline.slice(0, 120)}"${host ? " site:" + host : ""}`)}`;
}
