import { randomUUID } from "node:crypto";
import { one, q } from "./db";
import { redact } from "./env";

/** Acquire a named lock. A lock older than its TTL is stale and taken over (crash recovery). */
export async function acquireLock(name: string, ttlSec: number): Promise<string | null> {
  const holder = randomUUID();
  const row = await one<{ holder: string }>(
    `INSERT INTO job_locks (name, holder, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))
     ON CONFLICT (name) DO UPDATE SET holder = EXCLUDED.holder, expires_at = EXCLUDED.expires_at
       WHERE job_locks.expires_at < now()
     RETURNING holder`,
    [name, holder, ttlSec],
  );
  return row?.holder === holder ? holder : null;
}

export async function releaseLock(name: string, holder: string): Promise<void> {
  await q(`DELETE FROM job_locks WHERE name = $1 AND holder = $2`, [name, holder]);
}

export async function startRun(job: string): Promise<number> {
  const r = await one<{ id: number }>(`INSERT INTO runs (job) VALUES ($1) RETURNING id`, [job]);
  return r!.id;
}

export async function endRun(id: number, success: boolean, summary: string, error?: string): Promise<void> {
  await q(`UPDATE runs SET ended_at = now(), success = $2, summary = $3, error = $4 WHERE id = $1`,
    [id, success, redact(summary).slice(0, 4000), error ? redact(error).slice(0, 4000) : null]);
}

export async function kvGet<T>(key: string): Promise<T | null> {
  const r = await one<{ value: T }>(`SELECT value FROM kv WHERE key = $1`, [key]);
  return r ? r.value : null;
}
export async function kvSet(key: string, value: unknown): Promise<void> {
  await q(`INSERT INTO kv (key, value, updated_at) VALUES ($1, $2, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, JSON.stringify(value)]);
}

/** Once-per-trading-day tasks. Returns true if this call claimed the task. */
export async function claimDailyTask(tradeDate: string, task: string, detail = ""): Promise<boolean> {
  const r = await q(`INSERT INTO daily_tasks (trade_date, task, detail) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING task`,
    [tradeDate, task, detail]);
  return r.length > 0;
}
export async function dailyTaskDone(tradeDate: string, task: string): Promise<boolean> {
  return !!(await one(`SELECT 1 FROM daily_tasks WHERE trade_date = $1 AND task = $2`, [tradeDate, task]));
}
export async function unclaimDailyTask(tradeDate: string, task: string): Promise<void> {
  await q(`DELETE FROM daily_tasks WHERE trade_date = $1 AND task = $2`, [tradeDate, task]);
}

/** Run one step; a failure is recorded and returned, never thrown, so other steps still run. */
export async function step<T>(name: string, log: string[], fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    const value = await fn();
    return { ok: true, value };
  } catch (e) {
    const msg = redact(String((e as Error)?.stack ?? e)).slice(0, 1500);
    log.push(`${name} FAILED: ${msg.split("\n")[0]}`);
    return { ok: false, error: msg };
  }
}

/** Runs in a row a single news source may fail before the team is alerted (the other source keeps the news flowing). */
export const NEWS_FAIL_ALERT_AFTER = 3;

/** Log line for one news source this run: a "FAILED" line (which alerts) only once it has failed NEWS_FAIL_ALERT_AFTER runs in a row. */
export function newsSourceLine(name: string, consecutiveFails: number, error: string): string {
  const first = error.split("\n")[0].slice(0, 200);
  if (consecutiveFails >= NEWS_FAIL_ALERT_AFTER) return `${name} FAILED: ${consecutiveFails} runs in a row: ${first}`;
  return `${name} unavailable this run (${consecutiveFails} of ${NEWS_FAIL_ALERT_AFTER} in a row before an alert), retried next run: ${first}`;
}

/** A news-source step that only counts as a failure after NEWS_FAIL_ALERT_AFTER failed runs in a row. */
export async function newsStep<T>(name: string, log: string[], fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  const key = `newsfail:${name}`;
  try {
    const value = await fn();
    await kvSet(key, 0).catch(() => {});
    return { ok: true, value };
  } catch (e) {
    const msg = redact(String((e as Error)?.message ?? e)).slice(0, 500);
    const n = ((await kvGet<number>(key).catch(() => 0)) ?? 0) + 1;
    await kvSet(key, n).catch(() => {});
    log.push(newsSourceLine(name, n, msg));
    return { ok: false, error: msg };
  }
}

export function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}
