import type { Rules } from "./rules";
import { isLastTradingDayOfWeek, tradingDayNumber, type Session } from "./calendar";

export type ExitDecision = { exit: false } | { exit: true; reason: "time" | "sell_all" | "week_end" | "max_hold" | "banned" };

/**
 * Time-based exit decision for one open position, evaluated at a given moment of the session.
 * slot "morning" = open + exit offset (9:45 ET by default), runs BEFORE new buys.
 * slot "late"    = close - 30 min, the safety net and the "hold max one day" case.
 * Buy day counts as day 1. Never later than day 3.
 */
export function timeExitDecision(args: {
  rules: Rules; sessions: Session[]; buyDay: string; today: string; slot: "morning" | "late";
  winning: boolean; symbolBanned: boolean;
}): ExitDecision {
  const { rules, sessions, buyDay, today, slot, winning, symbolBanned } = args;
  if (rules.sell_all_requested_at) return { exit: true, reason: "sell_all" };
  if (symbolBanned && rules.sell_banned_holdings) return { exit: true, reason: "banned" };
  const n = tradingDayNumber(sessions, buyDay, today);
  if (n <= 0) return { exit: false };
  const maxHold = Math.min(rules.max_hold_days, 3);
  if (n > maxHold) return { exit: true, reason: "max_hold" };                      // overdue (e.g. missed run)
  if (rules.flatten_on_last_day_of_week && isLastTradingDayOfWeek(sessions, today)) {
    return { exit: true, reason: "week_end" };
  }
  if (slot === "morning") {
    if (n >= 2 && n >= maxHold) return { exit: true, reason: "max_hold" };
    if (n >= rules.normal_exit_day && !winning) return { exit: true, reason: "time" };
    return { exit: false };
  }
  // late slot: whatever reaches its last allowed day must go before the close
  if (n >= maxHold) return { exit: true, reason: "max_hold" };
  return { exit: false };
}

/**
 * "Sell by" under the rules in force now (shown on the dashboards and in the report, so a rule change by email is
 * reflected at once): the last allowed hold day, or the last trading day of that week if positions are closed before
 * the weekend, whichever comes first. Null if a sell-everything request is pending (then: at the next trading window).
 */
export function sellByDate(sessions: Session[], buyDay: string, rules: Rules): string | null {
  if (rules.sell_all_requested_at) return null;
  const days = sessions.filter((s) => s.date >= buyDay).map((s) => s.date);
  const maxDay = days[Math.min(rules.max_hold_days, 3) - 1] ?? null;
  if (!rules.flatten_on_last_day_of_week) return maxDay;
  const weekEnd = days.find((d) => isLastTradingDayOfWeek(sessions, d)) ?? null;
  if (!maxDay) return weekEnd;
  return weekEnd && weekEnd < maxDay ? weekEnd : maxDay;
}

/** The exit-by date stored on a trade at fill time (latest allowed day). */
export function exitByDate(sessions: Session[], buyDay: string, rules: Rules): string | null {
  const days = sessions.filter((s) => s.date >= buyDay).map((s) => s.date);
  return days[Math.min(rules.max_hold_days, 3) - 1] ?? null;
}
