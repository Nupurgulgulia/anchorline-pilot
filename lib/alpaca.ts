import { ALPACA_DATA_BASE, ALPACA_PAPER_BASE, assertPaperOnly, env } from "./env";
import type { Session } from "./calendar";

export class AlpacaError extends Error {
  constructor(public status: number, public body: string, public path: string) {
    super(`Alpaca ${status} on ${path}: ${body.slice(0, 300)}`);
  }
}

function headers(): Record<string, string> {
  return {
    "APCA-API-KEY-ID": env.alpacaKeyId,
    "APCA-API-SECRET-KEY": env.alpacaSecret,
    "Content-Type": "application/json",
  };
}

/** fetch with timeout and retries on network errors, 429 and 5xx. 4xx are returned to the caller. */
async function call<T>(base: string, path: string, init: RequestInit = {}, retries = 3): Promise<T> {
  assertPaperOnly(ALPACA_PAPER_BASE);
  let last: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    try {
      const res = await fetch(base + path, { ...init, headers: headers(), signal: ctrl.signal, cache: "no-store" });
      const text = await res.text();
      if (res.ok) return (text ? JSON.parse(text) : null) as T;
      if (res.status === 429 || res.status >= 500) { last = new AlpacaError(res.status, text, path); }
      else throw new AlpacaError(res.status, text, path);
    } catch (e) {
      if (e instanceof AlpacaError && e.status < 500 && e.status !== 429) throw e;
      last = e;
    } finally {
      clearTimeout(timer);
    }
    await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
  }
  throw last;
}

const trade = <T>(path: string, init?: RequestInit, retries?: number) => call<T>(ALPACA_PAPER_BASE, path, init, retries);
const data = <T>(path: string) => call<T>(ALPACA_DATA_BASE, path);

export interface Account { account_number?: string; id?: string; created_at?: string; cash: string; equity: string; last_equity: string; buying_power: string; status: string; trading_blocked: boolean; account_blocked: boolean; }
export interface Position { symbol: string; qty: string; avg_entry_price: string; market_value: string; current_price: string; unrealized_pl: string; unrealized_plpc: string; side: string; }
export interface Order {
  id: string; client_order_id: string; symbol: string; side: string; type: string; order_class: string;
  qty: string | null; filled_qty: string; filled_avg_price: string | null; status: string;
  limit_price: string | null; stop_price: string | null; submitted_at: string | null; filled_at: string | null;
  created_at: string; updated_at: string | null; legs: Order[] | null; time_in_force: string;
}
export interface Asset { symbol: string; tradable: boolean; status: string; exchange: string; class: string; fractionable: boolean; }

export const alpaca = {
  account: () => trade<Account>("/v2/account"),
  positions: () => trade<Position[]>("/v2/positions"),
  clock: () => trade<{ timestamp: string; is_open: boolean; next_open: string; next_close: string }>("/v2/clock"),
  calendar: (start: string, end: string) => trade<Session[]>(`/v2/calendar?start=${start}&end=${end}`),
  asset: (symbol: string) => trade<Asset>(`/v2/assets/${encodeURIComponent(symbol)}`),
  orders: (params: { status?: string; after?: string; limit?: number; nested?: boolean; symbols?: string } = {}) => {
    const qs = new URLSearchParams({
      status: params.status ?? "all", limit: String(params.limit ?? 500), nested: String(params.nested ?? true), direction: "desc",
      ...(params.after ? { after: params.after } : {}), ...(params.symbols ? { symbols: params.symbols } : {}),
    });
    return trade<Order[]>(`/v2/orders?${qs}`);
  },
  orderByClientId: async (clientOrderId: string): Promise<Order | null> => {
    try {
      return await trade<Order>(`/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientOrderId)}&nested=true`);
    } catch (e) {
      if (e instanceof AlpacaError && e.status === 404) return null;
      throw e;
    }
  },
  /** No automatic retry: a retried POST could double-submit. Callers look up by client_order_id instead. */
  submitOrder: (body: Record<string, unknown>) => trade<Order>("/v2/orders", { method: "POST", body: JSON.stringify(body) }, 0),
  cancelOrder: async (id: string): Promise<"ok" | "not_cancelable"> => {
    try { await trade<null>(`/v2/orders/${id}`, { method: "DELETE" }); return "ok"; }
    catch (e) { if (e instanceof AlpacaError && (e.status === 422 || e.status === 404)) return "not_cancelable"; throw e; }
  },
  getOrder: (id: string) => trade<Order>(`/v2/orders/${id}?nested=true`),
  /** Cancel every open order, then liquidate every position (used for "sell everything"). */
  closeAllPositions: () => trade<unknown>("/v2/positions?cancel_orders=true", { method: "DELETE" }, 1),

  // ---- market data (free plan: real-time IEX; SIP history only if end >= 15 min ago) ----
  latestTrades: (symbols: string[]) =>
    data<{ trades: Record<string, { p: number; t: string }> }>(`/v2/stocks/trades/latest?symbols=${symbols.join(",")}&feed=iex`),
  snapshots: (symbols: string[]) =>
    data<Record<string, { latestTrade?: { p: number; t: string }; dailyBar?: { c: number; o: number }; prevDailyBar?: { c: number } }>>(
      `/v2/stocks/snapshots?symbols=${symbols.join(",")}&feed=iex`),
  bars: async (symbols: string[], timeframe: string, start: Date, end: Date): Promise<Record<string, Bar[]>> => {
    // SIP needs end at least 15 minutes in the past on the free plan.
    const safeEnd = new Date(Math.min(end.getTime(), Date.now() - 16 * 60000));
    const out: Record<string, Bar[]> = {};
    let token: string | undefined;
    for (let page = 0; page < 10; page++) {
      const qs = new URLSearchParams({
        symbols: symbols.join(","), timeframe, start: start.toISOString(), end: safeEnd.toISOString(),
        limit: "10000", adjustment: "raw", feed: "sip", ...(token ? { page_token: token } : {}),
      });
      const r = await data<{ bars: Record<string, Bar[]> | null; next_page_token: string | null }>(`/v2/stocks/bars?${qs}`);
      for (const [s, b] of Object.entries(r.bars ?? {})) out[s] = [...(out[s] ?? []), ...b];
      if (!r.next_page_token) break;
      token = r.next_page_token;
    }
    return out;
  },
  news: (params: { start: string; end?: string; pageToken?: string }) => {
    const qs = new URLSearchParams({
      start: params.start, limit: "50", sort: "asc", include_content: "true", exclude_contentless: "false",
      ...(params.end ? { end: params.end } : {}), ...(params.pageToken ? { page_token: params.pageToken } : {}),
    });
    return data<{ news: AlpacaNews[]; next_page_token: string | null }>(`/v1beta1/news?${qs}`);
  },
};

export interface Bar { t: string; o: number; h: number; l: number; c: number; v: number; vw?: number; }
export interface AlpacaNews {
  id: number; headline: string; author: string; created_at: string; updated_at: string;
  summary: string; content: string; symbols: string[]; source: string; url: string | null;
}
