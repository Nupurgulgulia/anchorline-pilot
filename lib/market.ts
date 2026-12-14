import { alpaca, type Bar } from "./alpaca";
import { q } from "./db";
import { kvGet, kvSet } from "./ops";
import { dateIn, ET } from "./time";
import { sessionTimes, type Session, type SessionTimes } from "./calendar";

/** Market calendar from Alpaca, cached so a temporary Alpaca outage does not stop exits. */
export async function getSessions(now = new Date()): Promise<Session[]> {
  const start = new Date(now.getTime() - 21 * 86400000).toISOString().slice(0, 10);
  const end = new Date(now.getTime() + 30 * 86400000).toISOString().slice(0, 10);
  try {
    const cached = await kvGet<{ at: string; sessions: Session[] }>("calendar");
    if (cached && Date.now() - new Date(cached.at).getTime() < 6 * 3600_000 && cached.sessions.some((s) => s.date >= dateIn(now, ET))) {
      return cached.sessions;
    }
    const sessions = (await alpaca.calendar(start, end)).map((s) => ({ date: s.date, open: s.open, close: s.close }));
    await kvSet("calendar", { at: new Date().toISOString(), sessions });
    return sessions;
  } catch (e) {
    const cached = await kvGet<{ at: string; sessions: Session[] }>("calendar");
    if (cached) return cached.sessions;
    throw e;
  }
}

export function todaySession(sessions: Session[], now = new Date()): SessionTimes | null {
  const s = sessions.find((x) => x.date === dateIn(now, ET));
  return s ? sessionTimes(s) : null;
}

export function previousSession(sessions: Session[], date: string): SessionTimes | null {
  const prev = sessions.filter((s) => s.date < date).at(-1);
  return prev ? sessionTimes(prev) : null;
}

export function nextSession(sessions: Session[], now = new Date()): SessionTimes | null {
  const today = dateIn(now, ET);
  for (const s of sessions) {
    const st = sessionTimes(s);
    if (s.date >= today && st.closeUtc > now) return st;
  }
  return null;
}

/** Latest prices (IEX real-time on the free plan). */
export async function latestPrices(symbols: string[]): Promise<Record<string, number>> {
  if (!symbols.length) return {};
  const out: Record<string, number> = {};
  for (let i = 0; i < symbols.length; i += 50) {
    const r = await alpaca.latestTrades(symbols.slice(i, i + 50));
    for (const [s, t] of Object.entries(r.trades ?? {})) if (t?.p > 0) out[s] = t.p;
  }
  return out;
}

/** Average daily traded value over the last 20 sessions from SIP daily bars, cached per day. */
export async function averageDailyValue(symbol: string, now = new Date()): Promise<number | null> {
  const today = dateIn(now, ET);
  const c = await q<{ adv_usd: string | null; adv_date: string | null }>(`SELECT adv_usd, adv_date::text FROM company_info WHERE symbol=$1`, [symbol]);
  if (c[0]?.adv_usd && c[0].adv_date === today) return Number(c[0].adv_usd);
  const bars = (await alpaca.bars([symbol], "1Day", new Date(now.getTime() - 40 * 86400000), now))[symbol] ?? [];
  const last = bars.slice(-20);
  if (last.length < 5) return null;
  const adv = last.reduce((a, b) => a + b.c * b.v, 0) / last.length;
  await q(`INSERT INTO company_info (symbol, adv_usd, adv_date) VALUES ($1,$2,$3)
           ON CONFLICT (symbol) DO UPDATE SET adv_usd=EXCLUDED.adv_usd, adv_date=EXCLUDED.adv_date, updated_at=now()`, [symbol, adv, today]);
  return adv;
}

/**
 * Reference price when the news came out: the last 1-minute SIP bar at or before publication
 * (falls back to the previous daily close). Recent minutes come from IEX via latest price.
 */
export async function priceAtTime(symbol: string, at: Date): Promise<number | null> {
  const ageMin = (Date.now() - at.getTime()) / 60000;
  if (ageMin < 16) return (await latestPrices([symbol]))[symbol] ?? null;
  const bars: Bar[] = (await alpaca.bars([symbol], "1Min", new Date(at.getTime() - 4 * 86400000), at))[symbol] ?? [];
  if (bars.length) return bars[bars.length - 1].c;
  const daily: Bar[] = (await alpaca.bars([symbol], "1Day", new Date(at.getTime() - 10 * 86400000), at))[symbol] ?? [];
  return daily.length ? daily[daily.length - 1].c : null;
}

/** Public link check: the news URL must answer 2xx/3xx (some sites refuse HEAD, so GET). */
export async function linkOpens(url: string): Promise<boolean> {
  if (!/^https:\/\//i.test(url)) return false;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: "GET", redirect: "follow", signal: ctrl.signal, cache: "no-store",
      headers: { "User-Agent": url.includes("sec.gov") ? (process.env.SEC_USER_AGENT ?? "Anchorline Pilot") : "Mozilla/5.0 (compatible; AnchorlinePilot/1.0)" },
    });
    // 403 from bot protection still means the page exists for a human browser; 404/410 do not.
    return res.ok || res.status === 403 || res.status === 429;
  } catch {
    return false;
  } finally { clearTimeout(t); }
}
