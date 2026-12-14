import { alpaca } from "./alpaca";
import { one, q } from "./db";
import { classifyOutcome, eventMultiplierFrom, excludedFromLearning, trustFrom } from "./learningMath";
import { nthTradingDay, sessionMoments, sessionTimes, type Session } from "./calendar";
import type { Rules } from "./rules";

const num = (x: unknown) => (x == null ? 0 : Number(x));

/** SPY price at a moment: the last 1-minute SIP bar at or before it (needs the moment to be 16+ minutes old). */
async function spyAt(t: Date): Promise<number | null> {
  const bars = (await alpaca.bars(["SPY"], "1Min", new Date(t.getTime() - 3 * 86400000), t)).SPY ?? [];
  return bars.length ? bars[bars.length - 1].c : null;
}
async function priceAt(symbol: string, t: Date): Promise<number | null> {
  const bars = (await alpaca.bars([symbol], "1Min", new Date(t.getTime() - 3 * 86400000), t))[symbol] ?? [];
  return bars.length ? bars[bars.length - 1].c : null;
}

async function credit(kind: "source" | "event", key: string, outcome: "win" | "loss", weight: number, ref: { trade?: number; shadow?: number }) {
  if (kind === "source") {
    const s = await one<{ starting_trust: string; wins: string; losses: string; current_trust: string }>(`SELECT * FROM sources WHERE key=$1`, [key]);
    if (!s) return;
    const wins = num(s.wins) + (outcome === "win" ? weight : 0);
    const losses = num(s.losses) + (outcome === "loss" ? weight : 0);
    const next = trustFrom(num(s.starting_trust), wins, losses);
    await q(`UPDATE sources SET wins=$2, losses=$3, current_trust=$4, updated_at=now() WHERE key=$1`, [key, wins, losses, next]);
    await q(`INSERT INTO trust_history (kind, key, old_value, new_value, credit, outcome, trade_id, shadow_id) VALUES ('source',$1,$2,$3,$4,$5,$6,$7)`,
      [key, num(s.current_trust), next, weight, outcome, ref.trade ?? null, ref.shadow ?? null]);
  } else {
    await q(`INSERT INTO event_multipliers (event_type) VALUES ($1) ON CONFLICT DO NOTHING`, [key]);
    const e = await one<{ wins: string; losses: string; multiplier: string }>(`SELECT * FROM event_multipliers WHERE event_type=$1`, [key]);
    const wins = num(e!.wins) + (outcome === "win" ? weight : 0);
    const losses = num(e!.losses) + (outcome === "loss" ? weight : 0);
    const next = eventMultiplierFrom(wins, losses);
    await q(`UPDATE event_multipliers SET wins=$2, losses=$3, multiplier=$4, updated_at=now() WHERE event_type=$1`, [key, wins, losses, next]);
    await q(`INSERT INTO trust_history (kind, key, old_value, new_value, credit, outcome, trade_id, shadow_id) VALUES ('event',$1,$2,$3,$4,$5,$6,$7)`,
      [key, num(e!.multiplier), next, weight, outcome, ref.trade ?? null, ref.shadow ?? null]);
  }
}

/** Learn from every closed trade not yet learned from (sold at least 20 minutes ago so SIP bars exist). */
export async function learnFromClosedTrades(log: string[]): Promise<number> {
  const rows = await q<{ id: number; symbol: string; buy_price: string; sell_price: string; buy_time: string; sell_time: string; sell_reason: string;
    source_key: string; second_source_key: string | null; event_type: string }>(
    `SELECT * FROM trades WHERE status='closed' AND NOT learned AND sell_time < now() - interval '20 minutes' AND buy_time IS NOT NULL LIMIT 20`);
  let n = 0;
  for (const t of rows) {
    try {
      if (excludedFromLearning(t.sell_reason) || !t.sell_price || !t.buy_price) {
        await q(`UPDATE trades SET learned=true, outcome='excluded' WHERE id=$1`, [t.id]);
        continue;
      }
      const [s0, s1] = await Promise.all([spyAt(new Date(t.buy_time)), spyAt(new Date(t.sell_time))]);
      if (!s0 || !s1) continue;                                            // try again next run
      const ret = (num(t.sell_price) / num(t.buy_price) - 1) * 100;
      const spy = (s1 / s0 - 1) * 100;
      const { excess, outcome } = classifyOutcome(ret, spy);
      await q(`UPDATE trades SET spy_return_pct=$2, excess_pct=$3, outcome=$4, learned=true WHERE id=$1`, [t.id, spy, excess, outcome]);
      if (outcome !== "neutral") {
        await credit("source", t.source_key, outcome, 1, { trade: t.id });
        if (t.second_source_key) await credit("source", t.second_source_key, outcome, 0.5, { trade: t.id });
        if (t.event_type) await credit("event", t.event_type, outcome, 1, { trade: t.id });
      }
      log.push(`learned ${t.symbol}: ${outcome} (excess ${excess.toFixed(2)}%)`);
      n++;
    } catch (e) {
      log.push(`learn ${t.symbol}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  return n;
}

/**
 * Shadow tracking of low-trust sources: each would-be trade is "bought" at the price when it was
 * signalled and "sold" at the normal time exit (day-2 morning exit). It counts as half a trade.
 */
export async function trackShadows(args: { rules: Rules; sessions: Session[]; now: Date; log: string[] }): Promise<void> {
  const { rules, sessions, now, log } = args;
  const fresh = await q<{ id: number; symbol: string; created_at: string; source_key: string; event_type: string }>(
    `SELECT s.id, s.symbol, s.created_at::text, n.source_key, s.event_type FROM signals s JOIN news_items n ON n.id=s.news_id
      WHERE s.status='shadow' AND NOT EXISTS (SELECT 1 FROM shadow_trades x WHERE x.signal_id=s.id) LIMIT 20`);
  for (const s of fresh) {
    await q(`INSERT INTO shadow_trades (signal_id, symbol, source_key, event_type, entry_time) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      [s.id, s.symbol, s.source_key, s.event_type, s.created_at]);
  }
  const open = await q<{ id: number; symbol: string; source_key: string; event_type: string; entry_time: string }>(
    `SELECT id, symbol, source_key, event_type, entry_time::text FROM shadow_trades WHERE NOT learned LIMIT 20`);
  for (const sh of open) {
    try {
      const entryDay = new Date(sh.entry_time).toISOString().slice(0, 10);
      const day2 = nthTradingDay(sessions, sessions.find((x) => x.date >= entryDay)?.date ?? entryDay, 2);
      const st = day2 ? sessions.find((x) => x.date === day2) : null;
      if (!st) continue;
      const exitAt = sessionMoments(sessionTimes(st), rules).exitAt;
      if (now.getTime() < exitAt.getTime() + 20 * 60000) continue;
      const [p0, p1, s0, s1] = await Promise.all([priceAt(sh.symbol, new Date(sh.entry_time)), priceAt(sh.symbol, exitAt), spyAt(new Date(sh.entry_time)), spyAt(exitAt)]);
      if (!p0 || !p1 || !s0 || !s1) { await q(`UPDATE shadow_trades SET learned=true, outcome='no_data' WHERE id=$1`, [sh.id]); continue; }
      const { excess, outcome } = classifyOutcome((p1 / p0 - 1) * 100, (s1 / s0 - 1) * 100);
      await q(`UPDATE shadow_trades SET entry_price=$2, exit_time=$3, exit_price=$4, excess_pct=$5, outcome=$6, learned=true WHERE id=$1`,
        [sh.id, p0, exitAt.toISOString(), p1, excess, outcome]);
      if (outcome !== "neutral") await credit("source", sh.source_key, outcome, 0.5, { shadow: sh.id });
      log.push(`shadow ${sh.symbol} (${sh.source_key}): ${outcome}`);
    } catch (e) {
      log.push(`shadow ${sh.symbol}: ${(e as Error).message.slice(0, 100)}`);
    }
  }
}
