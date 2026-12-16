import { alpaca } from "./alpaca";
import { q } from "./db";
import { env } from "./env";
import { kvGet, kvSet } from "./ops";
import { decodeEntities, normaliseText } from "./scoring";

const MAX_BODY = 20_000;

export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>|<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;|&#34;/g, '"').replace(/&#39;|&apos;|&#8217;|&rsquo;/g, "'").replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"')
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m) => decodeEntities(m))      // hex and other entities (SEC filings keep &#x2019; etc.)
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}

/** Similar headline test for the 24-hour duplicate rule. */
export function headlineSimilar(a: string, b: string): boolean {
  const tok = (s: string) => new Set(normaliseText(s).replace(/[^a-z0-9 ]/g, " ").split(" ").filter((w) => w.length > 2));
  const A = tok(a), B = tok(b);
  if (!A.size || !B.size) return false;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter) >= 0.7;
}

/** Fresh = newer than max-age hours, or newer than the previous session's close (covers weekends). */
export function freshCutoff(now: Date, prevCloseUtc: Date | null, maxAgeHours: number): Date {
  const byAge = new Date(now.getTime() - maxAgeHours * 3600_000);
  return prevCloseUtc && prevCloseUtc < byAge ? prevCloseUtc : byAge;
}

async function insertItem(it: { source: string; externalId: string; url: string; headline: string; body: string; symbols: string[]; publishedAt: string }) {
  const rows = await q<{ id: number }>(
    `INSERT INTO news_items (source_key, external_id, url, headline, body, symbols, published_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (source_key, external_id) DO NOTHING RETURNING id`,
    [it.source, it.externalId, it.url, it.headline.slice(0, 500), it.body.slice(0, MAX_BODY), it.symbols, it.publishedAt],
  );
  if (!rows.length) return 0;
  const id = rows[0].id;
  // duplicate: same link, or near-same headline for an overlapping stock within 24 hours
  const recent = await q<{ id: number; headline: string; url: string }>(
    `SELECT id, headline, url FROM news_items
      WHERE id <> $1 AND status <> 'duplicate' AND published_at > $2::timestamptz - interval '24 hours'
        AND (url = $3 OR symbols && $4::text[])`, [id, it.publishedAt, it.url, it.symbols]);
  const dup = recent.find((r) => r.url === it.url || headlineSimilar(r.headline, it.headline));
  if (dup) await q(`UPDATE news_items SET status='duplicate', skip_reason=$2 WHERE id=$1`, [id, `duplicate of #${dup.id}`]);
  return 1;
}

/** Alpaca (Benzinga) news since the last item saved. */
export async function collectAlpacaNews(now = new Date()): Promise<number> {
  const last = await kvGet<string>("cursor:alpaca_news");
  const floor = new Date(now.getTime() - 72 * 3600_000);
  let start = last ? new Date(new Date(last).getTime() - 10 * 60000) : new Date(now.getTime() - 24 * 3600_000);
  if (start < floor) start = floor;
  let token: string | undefined;
  let saved = 0;
  let newest = last ?? start.toISOString();
  for (let page = 0; page < 8; page++) {
    const r = await alpaca.news({ start: start.toISOString(), pageToken: token });
    for (const n of r.news) {
      if (n.created_at > newest) newest = n.created_at;
      if (!n.url) continue;                                  // no public link -> cannot be traded on
      const symbols = (n.symbols ?? []).map((s) => s.toUpperCase()).filter((s) => /^[A-Z][A-Z.]{0,5}$/.test(s));
      if (!symbols.length) continue;
      const body = stripHtml([n.summary, n.content].filter(Boolean).join("\n"));
      saved += await insertItem({
        source: "benzinga", externalId: String(n.id), url: n.url, headline: n.headline, body,
        symbols, publishedAt: n.created_at,
      });
    }
    if (!r.next_page_token) break;
    token = r.next_page_token;
  }
  await kvSet("cursor:alpaca_news", newest);
  return saved;
}

// ---------------- SEC 8-K ----------------

const SEC_ITEMS_OF_INTEREST = ["1.01", "2.01", "2.02", "7.01", "8.01"];
let lastSecCall = 0;
/** SEC request; a timeout, 429 or 5xx is retried once after a short pause (SEC is sometimes briefly slow). */
async function secFetch(url: string, timeoutMs = 12_000): Promise<string> {
  try {
    return await secFetchOnce(url, timeoutMs);
  } catch (e) {
    if (!isTransientSecError(e)) throw e;
    await new Promise((r) => setTimeout(r, 1500));
    return await secFetchOnce(url, timeoutMs);
  }
}

export function isTransientSecError(e: unknown): boolean {
  const err = e as { name?: string; message?: string };
  return err?.name === "AbortError" || /aborted|timed out|ECONNRESET|ETIMEDOUT|fetch failed|SEC (429|5\d\d) /i.test(String(err?.message ?? ""));
}

async function secFetchOnce(url: string, timeoutMs: number): Promise<string> {
  const wait = lastSecCall + 150 - Date.now();                  // stay well under 10 requests/second
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastSecCall = Date.now();
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { "User-Agent": env.secUserAgent, "Accept-Encoding": "gzip, deflate" }, signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`SEC ${res.status} ${url}`);
    return await res.text();
  } finally { clearTimeout(t); }
}

/** CIK (no leading zeros) -> first ticker. Refreshed once a day. */
export async function cikTickerMap(): Promise<Record<string, string>> {
  const cached = await kvGet<{ at: string; map: Record<string, string> }>("sec:cik_tickers");
  if (cached && Date.now() - new Date(cached.at).getTime() < 24 * 3600_000) return cached.map;
  const json = JSON.parse(await secFetch("https://www.sec.gov/files/company_tickers.json")) as Record<string, { cik_str: number; ticker: string }>;
  const map: Record<string, string> = {};
  for (const v of Object.values(json)) { const k = String(v.cik_str); if (!map[k]) map[k] = v.ticker.toUpperCase().replace("-", "."); }
  await kvSet("sec:cik_tickers", { at: new Date().toISOString(), map });
  return map;
}

export interface SecEntry { cik: string; company: string; link: string; updated: string; items: string[]; accession: string; form: string; }

export function parseSecAtom(xml: string): SecEntry[] {
  const out: SecEntry[] = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1];
    const title = (e.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "").trim();
    const form = (e.match(/<category[^>]*term="([^"]+)"/)?.[1] ?? title.split(" - ")[0]).trim();
    const cik = title.match(/\((\d{10})\)/)?.[1]?.replace(/^0+/, "") ?? "";
    const company = title.split(" - ").slice(1).join(" - ").replace(/\s*\(\d{10}\).*$/, "").trim();
    const link = e.match(/<link[^>]*href="([^"]+)"/)?.[1] ?? "";
    const updated = (e.match(/<updated>([^<]+)<\/updated>/)?.[1] ?? "").trim();
    const summary = (e.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const items = [...summary.matchAll(/Item\s+(\d+\.\d+)/g)].map((x) => x[1]);
    const accession = e.match(/accession-number=([\d-]+)/)?.[1] ?? summary.match(/AccNo:\s*<\/b>\s*([\d-]+)/)?.[1] ?? summary.match(/AccNo:\s*([\d-]+)/)?.[1] ?? "";
    if (cik && link && updated) out.push({ cik, company, link, updated, items, accession, form });
  }
  return out;
}

/** Find the press-release exhibit (EX-99.x) or the main document of a filing; return its URL and text. */
async function secFilingText(entry: SecEntry): Promise<{ url: string; text: string } | null> {
  const base = entry.link.replace(/[^/]+$/, "");                          // .../edgar/data/CIK/ACCNODASH/
  const index = JSON.parse(await secFetch(base + "index.json")) as { directory: { item: { name: string; type?: string }[] } };
  const files = index.directory.item.map((i) => i.name).filter((n) => /\.(htm|html|txt)$/i.test(n) && !/index/i.test(n));
  const ex99 = files.find((n) => /ex-?99/i.test(n));
  const main = files.find((n) => /8-?k/i.test(n)) ?? files[0];
  const pick = ex99 ?? main;
  if (!pick) return null;
  const url = base + pick;
  return { url, text: stripHtml(await secFetch(url)).slice(0, MAX_BODY) };
}

export async function collectSec8k(maxFilings = 12): Promise<number> {
  const xml = await secFetch("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&start=0&count=100&output=atom");
  const entries = parseSecAtom(xml).filter((e) => e.form === "8-K" && e.items.some((i) => SEC_ITEMS_OF_INTEREST.includes(i)));
  const tickers = await cikTickerMap();
  let saved = 0, fetched = 0;
  for (const e of entries) {
    if (fetched >= maxFilings) break;
    const symbol = tickers[e.cik];
    if (!symbol) continue;                                                 // not a listed stock we can map
    const extId = e.accession || e.link;
    const exists = await q(`SELECT 1 FROM news_items WHERE source_key='sec_8k' AND external_id=$1`, [extId]);
    if (exists.length) continue;
    fetched++;
    try {
      const doc = await secFilingText(e);
      if (!doc || doc.text.length < 200) continue;
      saved += await insertItem({
        source: "sec_8k", externalId: extId, url: doc.url,
        headline: `${e.company} 8-K (Items ${e.items.join(", ")})`, body: doc.text, symbols: [symbol], publishedAt: new Date(e.updated).toISOString(),
      });
    } catch { /* one bad filing never stops the run */ }
  }
  return saved;
}

/** SIC description for sector bans (cached per symbol). */
export async function sectorOf(symbol: string): Promise<string | null> {
  const row = await q<{ sic_desc: string | null; updated_at: string }>(`SELECT sic_desc, updated_at FROM company_info WHERE symbol=$1`, [symbol]);
  if (row[0]?.sic_desc) return row[0].sic_desc;
  const tickers = await cikTickerMap();
  const cik = Object.entries(tickers).find(([, t]) => t === symbol)?.[0];
  if (!cik) return null;
  const sub = JSON.parse(await secFetch(`https://data.sec.gov/submissions/CIK${cik.padStart(10, "0")}.json`)) as { sic?: string; sicDescription?: string; name?: string };
  await q(`INSERT INTO company_info (symbol, cik, name, sic, sic_desc) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (symbol) DO UPDATE SET cik=EXCLUDED.cik, name=EXCLUDED.name, sic=EXCLUDED.sic, sic_desc=EXCLUDED.sic_desc, updated_at=now()`,
    [symbol, cik, sub.name ?? null, sub.sic ?? null, sub.sicDescription ?? null]);
  return sub.sicDescription ?? null;
}
