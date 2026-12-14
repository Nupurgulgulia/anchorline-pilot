import { z } from "zod";
import { one, q } from "./db";

/**
 * Every threshold the system uses. Stored as versioned JSON in the `rules` table;
 * Karthik's emails create new versions. Bounds below are the hard floors that no
 * email and no learning can cross (entry bar never lowered, cash floor never below 10%).
 */
export const RulesSchema = z.object({
  // sizing and portfolio limits
  position_pct: z.number().min(0.5).max(9),
  max_position_pct: z.number().min(1).max(20),
  trim_pct: z.number().min(1).max(20),
  max_open_positions: z.number().int().min(0).max(14),
  cash_floor_pct: z.number().min(10).max(100),
  // order shape
  limit_offset_pct: z.number().min(0).max(1),
  stop_loss_pct: z.number().min(0.5).max(3),
  take_profit_pct: z.number().min(1).max(20),
  unfilled_cancel_min: z.number().min(1).max(60),
  // holding period (buy day = day 1)
  normal_exit_day: z.number().int().min(1).max(3),
  max_hold_days: z.number().int().min(1).max(3),
  exit_offset_min: z.number().int().min(5).max(120),        // time exits at open + N minutes
  entry_offset_min: z.number().int().min(5).max(120),       // entries start at open + N minutes
  buy_cutoff_et: z.string().regex(/^\d{2}:\d{2}$/),
  flatten_on_last_day_of_week: z.boolean(),
  // stock filters
  min_price: z.number().min(5),
  min_adv_usd: z.number().min(20_000_000),
  max_chase_pct: z.number().min(0).max(8),
  daily_brake_pct: z.number().min(0.5).max(3),
  // pacing
  weekly_buy_target: z.number().int().min(0).max(40),
  planned_buys_by_days_left: z.record(z.string(), z.number().int().min(0).max(14)),
  max_buys_per_day: z.number().int().min(0).max(14),
  // entry bar (floors are the rubric; emails may only raise them)
  min_materiality: z.number().int().min(3).max(5),
  min_confidence: z.number().min(0.5).max(1),
  min_score: z.number().min(0.3).max(2),
  max_news_age_hours: z.number().min(1).max(18),
  trust_alone: z.number().min(0.35).max(1),
  trust_muted: z.number().min(0.2).max(1),
  require_two_sources: z.boolean(),
  bad_news_exit_materiality: z.number().int().min(1).max(5),
  // Karthik's conditions
  buying_paused: z.boolean(),
  pause_reason: z.string().nullable(),
  no_trade_dates: z.array(z.string()),                     // YYYY-MM-DD (ET); expire by themselves
  banned_symbols: z.array(z.string()),
  banned_sectors: z.array(z.string()),                     // matched against SEC SIC description / sector keywords
  sell_banned_holdings: z.boolean(),
  sell_all_requested_at: z.string().nullable(),            // ISO time; executed at next open window
  report_time_ist: z.string().regex(/^\d{2}:\d{2}$/),
  report_to: z.array(z.string()),
  custom_conditions: z.array(z.object({ text: z.string(), added_at: z.string(), email_id: z.number().nullable() })),
});
export type Rules = z.infer<typeof RulesSchema>;

export const DEFAULT_RULES: Rules = {
  position_pct: 6,
  max_position_pct: 10,
  trim_pct: 9.5,
  max_open_positions: 14,
  cash_floor_pct: 10,
  limit_offset_pct: 0.5,
  stop_loss_pct: 3,
  take_profit_pct: 6,
  unfilled_cancel_min: 15,
  normal_exit_day: 2,
  max_hold_days: 3,
  exit_offset_min: 15,
  entry_offset_min: 15,
  buy_cutoff_et: "15:00",
  flatten_on_last_day_of_week: true,
  min_price: 5,
  min_adv_usd: 20_000_000,
  max_chase_pct: 8,
  daily_brake_pct: 3,
  weekly_buy_target: 25,
  // trading days left in the week AFTER today -> planned buys today (Mon 8, Tue 6, Wed 6, Thu 5, Fri 0)
  planned_buys_by_days_left: { "4": 8, "3": 6, "2": 6, "1": 5, "0": 0 },
  max_buys_per_day: 10,
  min_materiality: 3,
  min_confidence: 0.5,
  min_score: 0.3,
  max_news_age_hours: 18,
  trust_alone: 0.35,
  trust_muted: 0.2,
  require_two_sources: false,
  bad_news_exit_materiality: 4,
  buying_paused: false,
  pause_reason: null,
  no_trade_dates: [],
  banned_symbols: [],
  banned_sectors: [],
  sell_banned_holdings: false,
  sell_all_requested_at: null,
  report_time_ist: "19:30",
  report_to: [],
  custom_conditions: [],
};

/** Cross-field invariants that must hold for any version. Returns problems, empty if fine. */
export function ruleInvariantProblems(r: Rules): string[] {
  const p: string[] = [];
  if (r.position_pct > r.max_position_pct - 1) p.push("position_pct must be at least 1 point below max_position_pct");
  if (r.trim_pct > r.max_position_pct) p.push("trim_pct must not exceed max_position_pct");
  if (r.trim_pct <= r.position_pct) p.push("trim_pct must exceed position_pct");
  if (r.normal_exit_day > r.max_hold_days) p.push("normal_exit_day must not exceed max_hold_days");
  if (r.trust_muted > r.trust_alone) p.push("trust_muted must not exceed trust_alone");
  if (r.take_profit_pct <= 0 || r.stop_loss_pct <= 0) p.push("stop and target must be positive");
  return p;
}

export function validateRules(input: unknown): { ok: true; rules: Rules } | { ok: false; problems: string[] } {
  const parsed = RulesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const inv = ruleInvariantProblems(parsed.data);
  return inv.length ? { ok: false, problems: inv } : { ok: true, rules: parsed.data };
}

/**
 * Apply a per-stock cap the rubric's way: cap X% -> buy at most X-1%, trim above X-0.5%.
 * Raising the cap never raises the position size above the default 6%.
 */
export function withPositionCap(r: Rules, capPct: number): Rules {
  return {
    ...r,
    max_position_pct: capPct,
    trim_pct: Math.max(capPct - 0.5, 0.75),
    position_pct: Math.min(DEFAULT_RULES.position_pct, r.position_pct, Math.max(capPct - 1, 0.5)),
  };
}

export async function getActiveRules(): Promise<{ version: number; rules: Rules }> {
  const row = await one<{ version: number; data: unknown }>("SELECT version, data FROM rules ORDER BY version DESC LIMIT 1");
  if (!row) throw new Error("No rules version in database");
  const v = validateRules({ ...DEFAULT_RULES, ...(row.data as object) });
  if (!v.ok) throw new Error(`Active rules invalid: ${v.problems.join("; ")}`);
  return { version: row.version, rules: v.rules };
}

export async function saveRulesVersion(rules: Rules, changedBy: string, summary: string): Promise<number> {
  const v = validateRules(rules);
  if (!v.ok) throw new Error(`Refusing to save invalid rules: ${v.problems.join("; ")}`);
  const rows = await q<{ version: number }>(
    `INSERT INTO rules (version, data, changed_by, summary)
     VALUES ((SELECT COALESCE(MAX(version),0)+1 FROM rules), $1, $2, $3) RETURNING version`,
    [JSON.stringify(v.rules), changedBy, summary],
  );
  return rows[0].version;
}
