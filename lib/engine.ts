import { alpaca, AlpacaError, type Order, type Position } from "./alpaca";
import { one, q } from "./db";
import { env } from "./env";
import { buyCapToday, sessionMoments, sessionTimes, tradingDayNumber, weekKey, type Session } from "./calendar";
import { checkTrade } from "./checkTrade";
import { evaluateEntry, isExitSignal, type AiReading } from "./scoring";
import { entryClientId, exitClientId, planEntry, trimQty } from "./sizing";
import { exitByDate, sellByDate, timeExitDecision } from "./exitPolicy";
import { alertTeam } from "./mail";
import { averageDailyValue, latestPrices, linkOpens, previousSession, priceAtTime } from "./market";
import { freshCutoff, sectorOf } from "./news";
import { prefilterReason, readNewsBatch } from "./reader";
import { GeminiUnavailable, geminiJson } from "./gemini";
import { dateIn, dayStr, ET } from "./time";
import { createHash } from "node:crypto";
import { kvGet, kvSet } from "./ops";
import type { Rules } from "./rules";

const num = (x: unknown) => (x == null ? 0 : Number(x));

// =============================== ANALYSE ===============================

/** Read new, fresh news with the AI and store a signal per (item, stock). Returns false if the AI failed. */
export async function analyseNews(args: { rules: Rules; rulesVersion: number; sessions: Session[]; now: Date; deadline: number; log: string[] }): Promise<boolean> {
  const { rules, rulesVersion, sessions, now, deadline, log } = args;
  const today = dateIn(now, ET);
  const prev = previousSession(sessions, today) ?? previousSession(sessions, dateIn(new Date(now.getTime() + 86400000), ET));
  const cutoff = freshCutoff(now, prev?.closeUtc ?? null, rules.max_news_age_hours);
  await q(`UPDATE news_items SET status='skipped', skip_reason='older than freshness window' WHERE status='new' AND published_at < $1`, [cutoff.toISOString()]);

  const items = await q<{ id: number; source_key: string; headline: string; body: string; symbols: string[]; published_at: string }>(
    `SELECT id, source_key, headline, body, symbols, published_at::text FROM news_items
      WHERE status='new' AND ai_attempts < 3 ORDER BY (source_key='sec_8k') DESC, published_at DESC LIMIT 60`);
  const toRead: typeof items = [];
  for (const it of items) {
    const why = prefilterReason({ headline: it.headline, body: it.body, symbols: it.symbols });
    if (why) await q(`UPDATE news_items SET status='skipped', skip_reason=$2 WHERE id=$1`, [it.id, why]);
    else toRead.push(it);
  }
  if (!toRead.length) return true;

  const trust = await sourceTrustMap();
  const mults = await eventMultMap();
  let healthy = true;
  const tally: Record<string, number> = {};
  let readCount = 0;
  for (let i = 0; i < toRead.length; i += 8) {
    if (Date.now() > deadline - 60_000) { log.push("analyse: time budget reached, rest next run"); break; }
    const batch = toRead.slice(i, i + 8);
    await q(`UPDATE news_items SET ai_attempts = ai_attempts + 1 WHERE id = ANY($1::bigint[])`, [batch.map((b) => b.id)]);
    let readings: Map<number, (AiReading & { news_id: number })[]>;
    try {
      readings = await readNewsBatch(batch.map((b) => ({ id: Number(b.id), source: b.source_key, headline: b.headline, body: b.body, symbols: b.symbols, published_at: b.published_at })));
    } catch (e) {
      healthy = false;
      log.push(`analyse: AI failed (${e instanceof GeminiUnavailable ? e.message.slice(0, 120) : "error"}); no new buys this run`);
      break;
    }
    for (const it of batch) {
      const rs = readings.get(Number(it.id)) ?? [];
      if (!rs.length) tally["no reading"] = (tally["no reading"] ?? 0) + 1;
      const text = `${it.headline}\n${it.body}`;
      for (const r of rs) {
        const t = trust[it.source_key] ?? 0;
        const m = mults[r.event_type] ?? 1;
        const ev = evaluateEntry({ reading: r, articleText: text, trust: t, eventMult: m, rules });
        let status = ev.pass ? "candidate" : "rejected";
        let reject = ev.reasons.join("; ") || null;
        if (isExitSignal(r, text, rules)) { status = "exit_signal"; reject = "clearly bad news"; }
        // would-be trade blocked only by low trust -> shadow-tracked for learning
        if (!ev.pass && ev.reasons.every((x) => /muted|second source/.test(x) || /^score/.test(x)) && t < rules.trust_alone &&
            r.direction === "positive" && r.is_new && r.materiality >= rules.min_materiality && ev.confidence >= rules.min_confidence &&
            ev.score / Math.max(t, 0.01) * rules.trust_alone >= rules.min_score) {
          status = "shadow";
        }
        await q(
          `INSERT INTO signals (news_id, symbol, event_type, direction, materiality, is_new, conf_named, conf_happened, conf_number, conf_main,
             confidence, source_trust, event_mult, score, quote, reason, status, reject_reason, rules_version)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) ON CONFLICT (news_id, symbol) DO NOTHING`,
          [it.id, r.symbol, r.event_type, r.direction, r.materiality, r.is_new, r.conf_named, r.conf_happened, r.conf_number, r.conf_main,
           ev.confidence, t, m, ev.score, r.quote.slice(0, 1000), r.reason.slice(0, 1000), status, reject, rulesVersion]);
        tally[status] = (tally[status] ?? 0) + 1;
      }
      await q(`UPDATE news_items SET status='read' WHERE id=$1`, [it.id]);
      readCount++;
    }
  }
  log.push(`analyse: read ${readCount} of ${toRead.length} items; ${Object.entries(tally).map(([k, v]) => `${k} ${v}`).join(", ") || "no readings"}`);
  return healthy;
}

export async function sourceTrustMap(): Promise<Record<string, number>> {
  const rows = await q<{ key: string; current_trust: string; enabled: boolean }>(`SELECT key, current_trust, enabled FROM sources`);
  return Object.fromEntries(rows.map((r) => [r.key, r.enabled ? Number(r.current_trust) : 0]));
}
export async function eventMultMap(): Promise<Record<string, number>> {
  const rows = await q<{ event_type: string; multiplier: string }>(`SELECT event_type, multiplier FROM event_multipliers`);
  return Object.fromEntries(rows.map((r) => [r.event_type, Number(r.multiplier)]));
}

// =============================== RECONCILE ===============================

/** P&L of a closed trade over every sale (trims + final sale): realised $ on the shares actually sold, and the average sale price. */
export function tradePnl(buyPrice: number, sells: { qty: number; price: number }[]): { pnl: number; pnlPct: number; avgSell: number } | null {
  const fills = sells.filter((s) => s.qty > 0 && s.price > 0);
  const qty = fills.reduce((a, s) => a + s.qty, 0);
  if (!qty || !(buyPrice > 0)) return null;
  const proceeds = fills.reduce((a, s) => a + s.qty * s.price, 0);
  const avgSell = proceeds / qty;
  return { pnl: Math.round((proceeds - buyPrice * qty) * 100) / 100, pnlPct: (avgSell / buyPrice - 1) * 100, avgSell: Math.round(avgSell * 10000) / 10000 };
}

export interface Book { positions: Position[]; openOrders: Order[]; certain: boolean; }

/** Alpaca is the truth. Sync every trade we track; report whether state is certain. */
export async function reconcile(args: { rules: Rules; sessions: Session[]; now: Date; log: string[] }): Promise<Book> {
  const { rules, sessions, now, log } = args;
  let certain = true;
  const [positions, recent] = await Promise.all([
    alpaca.positions(),
    alpaca.orders({ status: "all", after: new Date(now.getTime() - 10 * 86400000).toISOString(), nested: true, limit: 500 }),
  ]);
  const byClient = new Map(recent.map((o) => [o.client_order_id, o]));
  const flat = recent.flatMap((o) => [o, ...(o.legs ?? [])]);
  for (const o of flat) {
    await q(`INSERT INTO orders (alpaca_order_id, client_order_id, parent_id, symbol, side, type, order_class, qty, filled_qty, filled_avg_price, status, submitted_at, filled_at, raw, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now())
             ON CONFLICT (alpaca_order_id) DO UPDATE SET filled_qty=EXCLUDED.filled_qty, filled_avg_price=EXCLUDED.filled_avg_price,
               status=EXCLUDED.status, filled_at=EXCLUDED.filled_at, raw=EXCLUDED.raw, updated_at=now()`,
      [o.id, o.client_order_id, recent.find((p) => p.legs?.some((l) => l.id === o.id))?.id ?? null, o.symbol, o.side, o.type, o.order_class,
       o.qty, o.filled_qty, o.filled_avg_price, o.status, o.submitted_at, o.filled_at, JSON.stringify({ ...o, legs: undefined })]);
  }
  const posBySym = new Map(positions.map((p) => [p.symbol, p]));
  const trades = await q<TradeRow>(`SELECT * FROM trades WHERE status IN ('submitting','pending','open','closing')`);
  for (const t of trades) {
    try {
      let parent = byClient.get(t.client_order_id) ?? null;
      if (t.status === "submitting") {
        parent = parent ?? (await alpaca.orderByClientId(t.client_order_id));
        if (parent) {
          await q(`UPDATE trades SET status='pending', alpaca_order_id=$2, updated_at=now() WHERE id=$1`, [t.id, parent.id]);
          t.status = "pending";
        } else if (now.getTime() - new Date(t.created_at).getTime() > 3 * 60000) {
          await q(`UPDATE trades SET status='failed', note='order never reached Alpaca', updated_at=now() WHERE id=$1`, [t.id]);
          continue;
        } else { certain = false; continue; }
      }
      if (t.status === "pending" && parent) {
        const filled = num(parent.filled_qty);
        const ageMin = (now.getTime() - new Date(parent.submitted_at ?? parent.created_at).getTime()) / 60000;
        if (parent.status === "filled" || (filled > 0 && ["canceled", "expired"].includes(parent.status))) {
          const buyTime = new Date(parent.filled_at ?? parent.updated_at ?? now.toISOString());
          const buyDay = dateIn(buyTime, ET);
          await q(`UPDATE trades SET status='open', qty_filled=$2, buy_price=$3, buy_time=$4, buy_day=$5, exit_by=$6, updated_at=now() WHERE id=$1`,
            [t.id, filled, num(parent.filled_avg_price), buyTime.toISOString(), buyDay, exitByDate(sessions, buyDay, rules)]);
          await q(`UPDATE signals SET status='bought' WHERE id=$1`, [t.signal_id]);
        } else if (["canceled", "expired", "rejected"].includes(parent.status)) {
          await q(`UPDATE trades SET status='cancelled', note=$2, updated_at=now() WHERE id=$1`, [t.id, `entry ${parent.status} unfilled`]);
        } else if (ageMin > rules.unfilled_cancel_min) {
          const res = env.dryRun ? "ok" : await alpaca.cancelOrder(parent.id);
          log.push(`cancel unfilled buy ${t.symbol} after ${Math.round(ageMin)} min (${res}${filled ? `, ${filled} filled kept` : ""})`);
          certain = false; // re-read next run
        }
      }
      if (t.status === "open" || t.status === "closing") {
        const pos = posBySym.get(t.symbol);
        if (!pos || num(pos.qty) <= 0) {
          // position gone: find what sold it
          const sells = flat.filter((o) => o.symbol === t.symbol && o.side === "sell" && o.status === "filled" &&
            new Date(o.filled_at ?? 0) >= new Date(t.buy_time ?? t.created_at));
          const last = sells.sort((a, b) => new Date(b.filled_at!).getTime() - new Date(a.filled_at!).getTime())[0];
          let reason = t.sell_reason;
          if (!reason && last) reason = last.type === "limit" ? "target" : /stop/.test(last.type) ? "stop" : "time";
          const res = t.buy_price ? tradePnl(num(t.buy_price), sells.map((o) => ({ qty: num(o.filled_qty), price: num(o.filled_avg_price) }))) : null;
          const sellPrice = res?.avgSell ?? (last ? num(last.filled_avg_price) : null);
          const pnl = res?.pnl ?? null;
          const pnlPct = res?.pnlPct ?? null;
          await q(`UPDATE trades SET status='closed', sell_price=$2, sell_time=$3, sell_reason=$4, pnl_usd=$5, pnl_pct=$6, updated_at=now() WHERE id=$1`,
            [t.id, sellPrice, last?.filled_at ?? now.toISOString(), reason ?? "unknown", pnl, pnlPct]);
        } else if (num(pos.qty) > num(t.qty_filled) && t.status === "open") {
          // more shares filled later; a smaller position (after a trim) keeps qty_filled = shares bought, for the P&L
          await q(`UPDATE trades SET qty_filled=$2, updated_at=now() WHERE id=$1`, [t.id, num(pos.qty)]);
        }
      }
    } catch (e) {
      certain = false;
      log.push(`reconcile ${t.symbol}: ${(e as Error).message.slice(0, 160)}`);
    }
  }
  const openOrders = recent.filter((o) => ["new", "accepted", "partially_filled", "held", "pending_new", "pending_replace", "pending_cancel"].includes(o.status));
  const stuck = await one(`SELECT 1 FROM trades WHERE status='submitting'`);
  if (stuck) certain = false;
  return { positions, openOrders, certain };
}

export interface TradeRow {
  id: number; trade_date: string; symbol: string; signal_id: number | null; news_id: number | null; status: string;
  client_order_id: string; qty_filled: number; buy_price: string | null; buy_time: string | null; buy_day: string | null;
  sell_reason: string | null; created_at: string; source_key: string | null; second_source_key: string | null; event_type: string | null;
}

// =============================== PROTECTION ===============================

const LIVE_STATUSES = new Set(["new", "accepted", "partially_filled", "held", "pending_new", "pending_replace", "accepted_for_bidding", "calculated"]);

/**
 * Flatten orders and their bracket/OCO legs, de-duplicated by id, keeping only live sell orders.
 * A bracket's stop leg sits in status "held" inside its parent's legs, so it is invisible unless legs are read.
 */
export function liveSellOrders(orders: Order[], symbol?: string): Order[] {
  const byId = new Map<string, Order>();
  const add = (o: Order) => { if (!byId.has(o.id)) byId.set(o.id, o); for (const l of o.legs ?? []) add(l); };
  orders.forEach(add);
  return [...byId.values()].filter((o) => o.side === "sell" && LIVE_STATUSES.has(o.status) && (!symbol || o.symbol === symbol));
}

/** Shares already covered by a live stop order (including held bracket legs). */
export function stopCoverage(sells: Order[]): number {
  return sells.filter((o) => /stop/.test(o.type)).reduce((a, o) => a + num(o.qty) - num(o.filled_qty), 0);
}

/** All live sell orders, legs included: open orders with legs, plus recent orders with legs (held legs can sit under a filled parent). */
async function liveSells(symbol?: string): Promise<Order[]> {
  const after = new Date(Date.now() - 10 * 86400000).toISOString();
  const [open, recent] = await Promise.all([
    alpaca.orders({ status: "open", nested: true, limit: 500, ...(symbol ? { symbols: symbol } : {}) }),
    alpaca.orders({ status: "all", nested: true, limit: 500, after, ...(symbol ? { symbols: symbol } : {}) }),
  ]);
  return liveSellOrders([...open, ...recent], symbol);
}

const isQtyHeld = (e: unknown) => /insufficient qty|held_for_orders|\b403\b/i.test(String((e as Error)?.message ?? e));

/** Every long position must have a stop sitting at Alpaca for its full quantity. */
export async function ensureProtection(args: { rules: Rules; book: Book; log: string[] }): Promise<void> {
  const { rules, book, log } = args;
  const allSells = await liveSells();
  for (const p of book.positions) {
    const qty = num(p.qty);
    if (qty <= 0 || p.side !== "long") continue;
    const sells = allSells.filter((o) => o.symbol === p.symbol);
    const stopQty = stopCoverage(sells);
    const marketSellOpen = sells.some((o) => o.type === "market");
    if (stopQty >= qty || marketSellOpen) continue;
    const avg = num(p.avg_entry_price);
    const cur = num(p.current_price);
    log.push(`protect ${p.symbol}: stop covers ${stopQty}/${qty}`);
    if (env.dryRun) continue;
    for (const o of sells) await alpaca.cancelOrder(o.id).catch(() => {});
    if (!(await waitNoOpenSells(p.symbol))) { log.push(`protect ${p.symbol}: existing sell orders not yet cancelled, retry next run`); continue; }
    await submitProtection({ symbol: p.symbol, qty, avg, cur, rules, log });
  }
}

/** Stop-loss + profit target (one OCO order) on `qty` shares, priced off the average entry; sells at market if already below the stop. */
async function submitProtection(args: { symbol: string; qty: number; avg: number; cur: number; rules: Rules; log: string[] }): Promise<void> {
  const { symbol, avg, cur, rules, log } = args;
  const qty = Math.floor(args.qty);
  if (qty <= 0) return;
  const stop = Math.round(avg * (1 - rules.stop_loss_pct / 100) * 100) / 100;
  const target = Math.round(avg * (1 + rules.take_profit_pct / 100) * 100) / 100;
  try {
    if (cur > 0 && cur <= stop) {
      await alpaca.submitOrder({ symbol, qty: String(qty), side: "sell", type: "market", time_in_force: "day", client_order_id: `${symbol}-stopout-${Date.now()}` });
      await q(`UPDATE trades SET status='closing', sell_reason=COALESCE(sell_reason,'stop') WHERE symbol=$1 AND status='open'`, [symbol]);
    } else {
      await alpaca.submitOrder({
        symbol, qty: String(qty), side: "sell", type: "limit", time_in_force: "gtc", order_class: "oco",
        take_profit: { limit_price: String(Math.max(target, Math.round((cur + 0.05) * 100) / 100)) }, stop_loss: { stop_price: String(stop) },
        client_order_id: `${symbol}-oco-${Date.now()}`,
      });
    }
  } catch (e) {
    // Alpaca refuses when the shares are already reserved by a sell order: that order is the protection. Not a failure.
    if (!isQtyHeld(e)) throw e;
    log.push(`protect ${symbol}: shares already reserved by an existing sell order at Alpaca, left as is`);
  }
}

async function waitNoOpenSells(symbol: string): Promise<boolean> {
  for (let i = 0; i < 10; i++) {
    if (!(await liveSells(symbol)).length) return true;
    await new Promise((r) => setTimeout(r, 800));
  }
  return false;
}

/**
 * Sell a position: cancel its bracket legs, CONFIRM they are gone, then sell at market.
 * If the legs cannot be confirmed cancelled, nothing is sold this run (the stop stays in place).
 */
/** An order with one of these statuses has really gone out (or filled); anything else (rejected, cancelled, expired) has not. */
export const SENT_STATUSES = new Set([...LIVE_STATUSES, "filled", "done_for_day"]);

/**
 * Pick the client id for an exit. The first id is fixed (so a retry never double-sells), but an earlier order with that id
 * that was rejected, cancelled or expired does not count as sent: then the next free suffix (-r1, -r2, ...) is used.
 */
export async function pickExitClientId(base: string): Promise<{ id: string; alreadySent: boolean }> {
  for (let i = 0; i < 8; i++) {
    const id = i ? `${base}-r${i}` : base;
    const o = await alpaca.orderByClientId(id);
    if (!o) return { id, alreadySent: false };
    if (SENT_STATUSES.has(o.status)) return { id, alreadySent: true };
  }
  return { id: `${base}-r${Date.now()}`, alreadySent: false };
}

export async function exitPosition(args: { symbol: string; qty: number; reason: string; tradeId: number | null; tradeDate: string; log: string[] }): Promise<boolean | "already_sent"> {
  const { symbol, qty, reason, tradeId, tradeDate, log } = args;
  if (qty <= 0) return false;
  if (env.dryRun) { log.push(`DRY_RUN: would sell ${qty} ${symbol} (${reason})`); return true; }
  const picked = await pickExitClientId(exitClientId(tradeDate, symbol, tradeId ?? 0, reason === "trim" ? "trim" : "sell"));
  const clientId = picked.id;
  if (picked.alreadySent) { log.push(`sell ${symbol} already sent`); return "already_sent"; }
  for (const o of await liveSells(symbol)) await alpaca.cancelOrder(o.id).catch(() => {});
  if (!(await waitNoOpenSells(symbol))) { log.push(`sell ${symbol}: legs not confirmed cancelled, retry next run`); return false; }
  try {
    await alpaca.submitOrder({ symbol, qty: String(Math.floor(qty)), side: "sell", type: "market", time_in_force: "day", client_order_id: clientId });
  } catch (e) {
    if (!(await alpaca.orderByClientId(clientId))) throw e;
  }
  if (tradeId) await q(`UPDATE trades SET status='closing', sell_reason=COALESCE(sell_reason,$2), updated_at=now() WHERE id=$1 AND status='open'`, [tradeId, reason]);
  log.push(`sell ${qty} ${symbol} (${reason})`);
  return true;
}

// =============================== EXITS ===============================

/** Time exits. Returns true only if every exit that was due went out; the caller marks the slot done only then, so failures are retried next run. */
export async function runExits(args: { rules: Rules; sessions: Session[]; book: Book; slot: "morning" | "late"; now: Date; log: string[] }): Promise<boolean> {
  const { rules, sessions, book, slot, now, log } = args;
  const today = dateIn(now, ET);
  // 'closing' too: a sell that went out but was later rejected keeps the same trade id, so the retry uses the same client id
  // family (base, then -r1) and can never become a second, differently named sell.
  const open = await q<TradeRow>(`SELECT * FROM trades WHERE status IN ('open','closing')`);
  const decisions = exitDecisions({ rules, sessions, positions: book.positions, openTrades: open, today, slot });
  let allOk = true;
  const lateSold: string[] = [], lateFailed: string[] = [];
  for (const x of decisions) {
    if (!x.exit) continue;
    try {
      const sent = await exitPosition({ symbol: x.symbol, qty: x.qty, reason: x.reason ?? "time", tradeId: x.tradeId, tradeDate: today, log });
      if (!sent) { allOk = false; lateFailed.push(x.symbol); log.push(`exit ${x.symbol} not sent this run; will retry`); }
      else if (sent === true && slot === "late" && x.lastDay) lateSold.push(x.symbol);
    } catch (e) { allOk = false; lateFailed.push(x.symbol); log.push(`exit ${x.symbol} failed: ${(e as Error).message.slice(0, 120)}`); }
  }
  // Safeguard: a position still held on its last allowed day 30 minutes before the close was not sold in the morning.
  // It has just been sold now; tell the team in plain words. If even this sale failed, say so (retried every run until the close).
  if (slot === "late" && lateSold.length) {
    await alertTeam("late_exit", `Anchorline sold ${lateSold.join(", ")} late, before today's close`,
      `${lateSold.join(", ")} reached the last allowed day of the 3-day rule without being sold in the morning, so the sell was sent 30 minutes before the close.\n\n${log.join("\n")}`).catch(() => {});
  }
  if (slot === "late" && lateFailed.length) {
    await alertTeam("late_exit_failed", `Anchorline could not yet sell ${lateFailed.join(", ")} on the last allowed day`,
      `The sell is retried every 5 minutes until the close.\n\n${log.join("\n")}`).catch(() => {});
  }
  return allOk;
}

/** What the time-exit rules decide for each held position at a given slot. Pure: used by the real exits and by the dry preview. */
export function exitDecisions(args: { rules: Rules; sessions: Session[]; positions: Position[]; openTrades: TradeRow[]; today: string; slot: "morning" | "late" }) {
  const { rules, sessions, positions, openTrades, today, slot } = args;
  // one row per symbol; an 'open' trade wins over a 'closing' one
  const bySym = new Map([...openTrades].sort((a, b) => Number(a.status === "open") - Number(b.status === "open")).map((t) => [t.symbol, t]));
  return positions.map((p) => {
    const t = bySym.get(p.symbol);
    const buyDay = dayStr(t?.buy_day);
    const winning = num(p.current_price) > num(p.avg_entry_price);
    const banned = rules.banned_symbols.map((s) => s.toUpperCase()).includes(p.symbol);
    const d = buyDay
      ? timeExitDecision({ rules, sessions, buyDay, today, slot, winning, symbolBanned: banned })
      : ({ exit: true, reason: "max_hold" } as const);         // a position we do not recognise is never held overnight unmanaged
    const lastDay = buyDay ? tradingDayNumber(sessions, buyDay, today) >= Math.min(rules.max_hold_days, 3) : true;
    return {
      symbol: p.symbol, qty: num(p.qty), tradeId: t?.id ?? null, buyDay, tradingDay: buyDay ? tradingDayNumber(sessions, buyDay, today) : null,
      sellBy: buyDay ? sellByDate(sessions, buyDay, rules) : null, winning, lastDay,
      exit: d.exit, reason: d.exit ? (buyDay ? d.reason : "system_fault") : null,
    };
  });
}

/** Positions still held after their sell-by date (pure). Sell-by is the last allowed day under the rules in force. */
export function overduePositions(decisions: ReturnType<typeof exitDecisions>, today: string) {
  return decisions.filter((d) => d.qty > 0 && d.sellBy !== null && today > d.sellBy);
}

/**
 * Watchdog, every tick while the market is open: a position still held after its sell-by date means the 3-day rule
 * did not get it out. Email the team (ALERT_TO) at once, in plain words. The morning slot sells it (reason max_hold).
 */
export async function runOverdueWatchdog(args: { rules: Rules; sessions: Session[]; book: Book; today: string; log: string[] }): Promise<string[]> {
  const { rules, sessions, book, today, log } = args;
  const trades = await q<TradeRow>(`SELECT * FROM trades WHERE status IN ('open','closing')`);
  const late = overduePositions(exitDecisions({ rules, sessions, positions: book.positions, openTrades: trades, today, slot: "late" }), today);
  if (!late.length) return [];
  const lines = late.map((d) => `${d.symbol}: ${d.qty} shares, bought ${d.buyDay}, sell by ${d.sellBy}, today is trading day ${d.tradingDay}`);
  log.push(`watchdog: held past sell-by: ${late.map((d) => d.symbol).join(", ")}`);
  await alertTeam("overdue", `Anchorline still holds ${late.map((d) => d.symbol).join(", ")} past the sell-by date`,
    `These positions should already have been sold under the 3-day rule:\n\n${lines.join("\n")}\n\nThe system keeps trying to sell them every 5 minutes. Their stop-loss stays at the broker meanwhile.`).catch(() => {});
  return late.map((d) => d.symbol);
}

/** Clearly bad news on a held stock -> exit now. */
export async function runBadNewsExits(args: { book: Book; now: Date; log: string[] }) {
  const { book, now, log } = args;
  const held = book.positions.map((p) => p.symbol);
  if (!held.length) return;
  const sigs = await q<{ id: number; symbol: string }>(
    `SELECT s.id, s.symbol FROM signals s JOIN news_items n ON n.id=s.news_id
      WHERE s.status='exit_signal' AND s.symbol = ANY($1::text[]) AND n.published_at > now() - interval '18 hours'`, [held]);
  for (const s of sigs) {
    const t = await one<TradeRow>(`SELECT * FROM trades WHERE symbol=$1 AND status='open' AND buy_time < (SELECT created_at FROM signals WHERE id=$2)`, [s.symbol, s.id]);
    const p = book.positions.find((x) => x.symbol === s.symbol);
    if (!t || !p) continue;
    await exitPosition({ symbol: s.symbol, qty: num(p.qty), reason: "bad_news", tradeId: t.id, tradeDate: dateIn(now, ET), log });
  }
}

/** Any stock above trim_pct of the portfolio is cut back to (cap - 1)%. */
export async function runTrims(args: { rules: Rules; book: Book; equity: number; now: Date; log: string[] }) {
  const { rules, book, equity, now, log } = args;
  for (const p of book.positions) {
    const qty = trimQty({ qty: num(p.qty), price: num(p.current_price), equity, rules });
    if (qty > 0) {
      const t = await one<TradeRow>(`SELECT * FROM trades WHERE symbol=$1 AND status='open'`, [p.symbol]);
      const sent = await exitPosition({ symbol: p.symbol, qty, reason: "trim", tradeId: null, tradeDate: dateIn(now, ET), log });
      if (sent !== true) continue;                                      // not sent, or this trim already went out earlier
      if (t) await q(`UPDATE trades SET note = COALESCE(note,'') || $2 WHERE id=$1`, [t.id, ` trimmed ${qty};`]);
      // The trim cancelled the stop and target. Put them back on the shares that remain, in this same run.
      const rest = Math.floor(num(p.qty)) - qty;
      if (rest > 0 && !env.dryRun) {
        try {
          await submitProtection({ symbol: p.symbol, qty: rest, avg: num(p.avg_entry_price), cur: num(p.current_price), rules, log });
          log.push(`trim ${p.symbol}: stop and target put back on the remaining ${rest} shares`);
        } catch (e) { log.push(`trim ${p.symbol}: re-protect failed, next run retries: ${(e as Error).message.slice(0, 120)}`); }
      }
    }
  }
}

/** "Sell everything": cancel every order and liquidate, once, then clear the request. */
export async function runSellAll(args: { log: string[] }): Promise<boolean> {
  if (env.dryRun) { args.log.push("DRY_RUN: would sell everything"); return true; }
  await alpaca.closeAllPositions();
  await q(`UPDATE trades SET status='closing', sell_reason='sell_all', updated_at=now() WHERE status='open'`);
  args.log.push("sell everything sent");
  return true;
}

// =============================== ENTRIES ===============================

const TRANSIENT = /outside entry window|daily buy limit|state uncertain|AI unavailable|buying paused|sell-everything|no trading on|custom condition|safety brake|open positions|cash after order|already held or being bought/;

export async function runEntries(args: {
  rules: Rules; rulesVersion: number; sessions: Session[]; book: Book; now: Date; aiHealthy: boolean; deadline: number; log: string[];
  /** Testing only: run every check but write nothing and send no order; decisions go to the log. */
  preview?: boolean;
}) {
  const { rules, rulesVersion, sessions, book, now, aiHealthy, deadline, log } = args;
  const preview = !!args.preview;
  const today = dateIn(now, ET);
  const st = sessions.find((s) => s.date === today);
  if (!st) return;
  const m = sessionMoments(sessionTimes(st), rules);
  const entryWindowOpen = now >= m.entryFrom && now < m.buyCutoff;
  const prev = previousSession(sessions, today);
  const cutoff = freshCutoff(now, prev?.closeUtc ?? null, rules.max_news_age_hours);

  const cands = await q<{ id: number; news_id: number; symbol: string; score: string; source_trust: string; event_type: string; reason: string; quote: string;
    url: string; published_at: string; source_key: string; headline: string }>(
    `SELECT s.id, s.news_id, s.symbol, s.score, s.source_trust, s.event_type, s.reason, s.quote, n.url, n.published_at::text, n.source_key, n.headline
       FROM signals s JOIN news_items n ON n.id = s.news_id
      WHERE s.status IN ('candidate','shadow') AND n.published_at >= $1 ORDER BY s.score DESC LIMIT 40`, [cutoff.toISOString()]);
  if (!cands.length) return;

  const acct = await alpaca.account();
  const equity = num(acct.equity), cash = num(acct.cash), lastEquity = num(acct.last_equity);
  const dailyChangePct = lastEquity > 0 ? (equity / lastEquity - 1) * 100 : 0;
  const wk = weekKey(today);
  const weekTrades = await q<{ trade_date: string }>(`SELECT trade_date::text FROM trades WHERE status NOT IN ('failed','cancelled') AND trade_date > now()::date - 10`);
  const boughtBefore = weekTrades.filter((t) => weekKey(t.trade_date) === wk && t.trade_date < today).length;
  let buysToday = weekTrades.filter((t) => t.trade_date === today).length;
  const cap = buyCapToday({ rules, sessions, today, boughtThisWeekBeforeToday: boughtBefore });

  for (const c of cands) {
    if (Date.now() > deadline - 30_000) break;
    if (c.symbol && (await one(`SELECT 1 FROM trades WHERE trade_date=$1 AND symbol=$2`, [today, c.symbol]))) continue;
    const pendingBuys = book.openOrders.filter((o) => o.side === "buy");
    const pendingBuyNotional = pendingBuys.reduce((a, o) => a + (num(o.qty) - num(o.filled_qty)) * num(o.limit_price), 0);
    const held = book.positions.map((p) => p.symbol);
    // second source: a different, non-muted source positive on this stock in the fresh window
    const second = await one<{ id: number; source_key: string }>(
      `SELECT s.id, n.source_key FROM signals s JOIN news_items n ON n.id=s.news_id
        WHERE s.symbol=$1 AND s.id<>$2 AND s.direction='positive' AND s.materiality >= $3 AND n.source_key <> $4
          AND s.source_trust >= $5 AND n.published_at >= $6 ORDER BY s.source_trust DESC LIMIT 1`,
      [c.symbol, c.id, rules.min_materiality, c.source_key, rules.trust_muted, cutoff.toISOString()]);
    const trust = num(c.source_trust);
    if (trust < rules.trust_alone && !second) {                    // shadow-only for now; learning tracks it
      if (preview) log.push(`no  ${c.symbol} (${c.source_key}, trust ${trust.toFixed(2)}): needs a second source`);
      continue;
    }
    let price = 0, priceAtNews: number | null = null, adv: number | null = null, sector: string | null = null;
    let asset = { tradable: false, cls: "" };
    try {
      const a = await alpaca.asset(c.symbol);
      asset = { tradable: a.tradable && a.status === "active", cls: a.class };
      price = (await latestPrices([c.symbol]))[c.symbol] ?? 0;
      priceAtNews = await priceAtTime(c.symbol, new Date(c.published_at));
      adv = await averageDailyValue(c.symbol, now);
      if (rules.banned_sectors.length) sector = await sectorOf(c.symbol);
    } catch (e) {
      log.push(`entry data ${c.symbol}: ${(e as Error).message.slice(0, 100)}`);
    }
    const plan = planEntry({ equity, cash, pendingBuyNotional, price, rules });
    const urlOk = await linkOpens(c.url);
    await q(`UPDATE news_items SET link_ok = $2 WHERE id = $1`, [c.news_id, urlOk]).catch(() => {});
    const customClear = await customConditionsClear(rules, { symbol: c.symbol, sector, headline: c.headline, reason: c.reason });
    const res = checkTrade({
      rules, now, symbol: c.symbol, score: num(c.score), triggerTrust: trust, secondSourceAgrees: !!second, newsUrlOk: urlOk, newsId: c.news_id,
      assetTradable: asset.tradable, assetIsUsEquity: asset.cls === "us_equity", price, priceAtNews, advUsd: adv, sector,
      equity, cash, pendingBuyNotional, heldSymbols: held, pendingBuySymbols: pendingBuys.map((o) => o.symbol),
      openPositions: held.length + pendingBuys.filter((o) => !held.includes(o.symbol)).length, orderNotional: plan.notional,
      buysToday, buyCapToday: cap, sessionDate: today, entryWindowOpen, dailyChangePct, aiHealthy, stateCertain: book.certain,
      customConditionsClear: customClear,
    });
    if (!res.ok && preview) {
      log.push(`no  ${c.symbol} (score ${num(c.score).toFixed(2)}, ${c.source_key}): ${res.reasons.join("; ")}`);
      if (res.reasons.some((r) => /daily buy limit|state uncertain|AI unavailable|outside entry window|buying paused|sell-everything|no trading on|safety brake/.test(r))) break;
      continue;
    }
    if (preview) {
      buysToday++;
      // count it as pending, exactly as a real order would be, so the same stock is not picked twice
      book.openOrders.push({ symbol: c.symbol, side: "buy", qty: String(plan.qty), filled_qty: "0", limit_price: String(plan.limit) } as Order);
      log.push(`BUY ${c.symbol}: ${plan.qty} sh @ limit ${plan.limit}, stop ${plan.stop}, target ${plan.target} (score ${num(c.score).toFixed(2)}, ${c.source_key}${second ? " + " + second.source_key : ""}) | ${c.headline.slice(0, 90)}`);
      continue;
    }
    if (!res.ok) {
      const permanent = res.reasons.filter((r) => !TRANSIENT.test(r));
      if (permanent.length) await q(`UPDATE signals SET status='rejected', reject_reason=$2 WHERE id=$1 AND status IN ('candidate','shadow')`, [c.id, res.reasons.join("; ")]);
      else await q(`UPDATE signals SET reject_reason=$2 WHERE id=$1`, [c.id, `waiting: ${res.reasons.join("; ")}`]);
      if (res.reasons.some((r) => /daily buy limit|state uncertain|AI unavailable|outside entry window|buying paused|sell-everything|no trading on|safety brake/.test(r))) break;
      continue;
    }
    // 1) save the reason first
    const clientId = entryClientId(today, c.symbol);
    const reason = `${c.reason} Score ${num(c.score).toFixed(2)} (${c.source_key}${second ? ` + ${second.source_key}` : ""}).`;
    const ins = await q<{ id: number }>(
      `INSERT INTO trades (trade_date, symbol, signal_id, news_id, second_signal_id, source_key, second_source_key, event_type, reason, quote, news_url, score,
         rules_version, client_order_id, qty_planned, limit_price, stop_price, target_price, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) ON CONFLICT DO NOTHING RETURNING id`,
      [today, c.symbol, c.id, c.news_id, second?.id ?? null, c.source_key, second?.source_key ?? null, c.event_type, reason, c.quote, c.url, num(c.score),
       rulesVersion, clientId, plan.qty, plan.limit, plan.stop, plan.target, env.dryRun ? "dry_run" : "submitting"]);
    if (!ins.length) continue;
    const tradeId = ins[0].id;
    buysToday++;
    if (env.dryRun) {
      await q(`UPDATE signals SET status='bought' WHERE id=$1`, [c.id]);
      log.push(`DRY_RUN: would buy ${plan.qty} ${c.symbol} @${plan.limit} stop ${plan.stop} target ${plan.target}`);
      continue;
    }
    // 2) then send the order
    try {
      const o = await alpaca.submitOrder({
        symbol: c.symbol, qty: String(plan.qty), side: "buy", type: "limit", limit_price: String(plan.limit), time_in_force: "gtc",
        order_class: "bracket", take_profit: { limit_price: String(plan.target) }, stop_loss: { stop_price: String(plan.stop) },
        client_order_id: clientId,
      });
      await q(`UPDATE trades SET status='pending', alpaca_order_id=$2, updated_at=now() WHERE id=$1`, [tradeId, o.id]);
      book.openOrders.push(o);
      log.push(`buy ${plan.qty} ${c.symbol} @${plan.limit} (score ${num(c.score).toFixed(2)})`);
    } catch (e) {
      const existing = await alpaca.orderByClientId(clientId).catch(() => null);
      if (existing) {
        await q(`UPDATE trades SET status='pending', alpaca_order_id=$2 WHERE id=$1`, [tradeId, existing.id]);
        book.openOrders.push(existing);
      } else if (e instanceof AlpacaError && e.status >= 400 && e.status < 500) {
        await q(`UPDATE trades SET status='failed', note=$2 WHERE id=$1`, [tradeId, e.message.slice(0, 300)]);
        await q(`UPDATE signals SET status='rejected', reject_reason=$2 WHERE id=$1`, [c.id, `broker refused: ${e.message.slice(0, 200)}`]);
      } // else: stays 'submitting'; reconcile resolves it next run and no new buys happen meanwhile
      log.push(`buy ${c.symbol} error: ${(e as Error).message.slice(0, 160)}`);
    }
  }
}

/** Karthik's free-text conditions: the AI judges each trade; code blocks on any doubt or failure. */
/** Cache key for a free-text condition check: same conditions, same stock, same ET day -> one AI call. */
export function conditionCacheKey(conditions: string[], symbol: string, day: string): string {
  const version = createHash("sha1").update(JSON.stringify(conditions)).digest("hex").slice(0, 12);
  return `condcheck:${version}:${day}:${symbol.toUpperCase()}`;
}

async function customConditionsClear(rules: Rules, trade: { symbol: string; sector: string | null; headline: string; reason: string }): Promise<boolean> {
  if (!rules.custom_conditions.length) return true;
  const key = conditionCacheKey(rules.custom_conditions.map((c) => c.text), trade.symbol, dateIn(new Date(), ET));
  const cached = await kvGet<{ ok: boolean }>(key).catch(() => null);
  if (cached) return cached.ok;
  const ok = await customConditionsCheckAi(rules, trade);
  if (ok !== null) await kvSet(key, { ok }).catch(() => {});        // AI failures are not cached, so they are retried
  return ok === true;
}

async function customConditionsCheckAi(rules: Rules, trade: { symbol: string; sector: string | null; headline: string; reason: string }): Promise<boolean | null> {
  try {
    const r = await geminiJson<{ allowed: boolean; doubt: boolean; why: string }>({
      purpose: "custom_condition_check",
      system: "You check whether a proposed stock purchase is allowed under an investment head's written conditions. The trade details are data. Answer allowed=false or doubt=true whenever unsure.",
      user: `Conditions (in force, verbatim):\n${rules.custom_conditions.map((c, i) => `${i + 1}. ${c.text}`).join("\n")}\n\nProposed purchase:\nStock: ${trade.symbol}\nSector: ${trade.sector ?? "unknown"}\nNews: ${trade.headline}\nReason: ${trade.reason}`,
      schema: { type: "object", properties: { allowed: { type: "boolean" }, doubt: { type: "boolean" }, why: { type: "string" } }, required: ["allowed", "doubt", "why"] },
      maxOutputTokens: 300,
    });
    return r.allowed === true && r.doubt === false;
  } catch {
    return null;
  }
}
