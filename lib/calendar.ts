import { addMinutes, zonedToUtc, ET } from "./time";
import type { Rules } from "./rules";

/** One trading session from Alpaca's calendar (date in ET, times "HH:MM" ET). */
export interface Session { date: string; open: string; close: string; }

export interface SessionTimes {
  date: string;
  openUtc: Date;
  closeUtc: Date;
}

export function sessionTimes(s: Session): SessionTimes {
  return { date: s.date, openUtc: zonedToUtc(s.date, s.open, ET), closeUtc: zonedToUtc(s.date, s.close, ET) };
}

/** Monday-based week key for a YYYY-MM-DD date. */
export function weekKey(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const dow = (t.getUTCDay() + 6) % 7; // Mon=0
  const mon = new Date(t.getTime() - dow * 86400000);
  return mon.toISOString().slice(0, 10);
}

/** Sessions sorted ascending. `today` is the session date we are in (or about to be in). */
export function tradingDaysLeftInWeek(sessions: Session[], today: string): number {
  const wk = weekKey(today);
  return sessions.filter((s) => s.date > today && weekKey(s.date) === wk).length;
}

export function isLastTradingDayOfWeek(sessions: Session[], today: string): boolean {
  return tradingDaysLeftInWeek(sessions, today) === 0;
}

/** Trading-day number of `today` counting `buyDay` as day 1 (0 if today is before buyDay). */
export function tradingDayNumber(sessions: Session[], buyDay: string, today: string): number {
  if (today < buyDay) return 0;
  return sessions.filter((s) => s.date >= buyDay && s.date <= today).length;
}

/** The trading date that is day N counting buyDay as day 1, or null if beyond the calendar we hold. */
export function nthTradingDay(sessions: Session[], buyDay: string, n: number): string | null {
  const days = sessions.filter((s) => s.date >= buyDay).map((s) => s.date);
  return days[n - 1] ?? null;
}

/**
 * How many new buys are allowed today.
 * planned = the rubric schedule by days left in the week (Mon 8 ... Fri 0).
 * If earlier days this week bought fewer than planned, the remaining weekly target is spread
 * evenly over the remaining buy days (e.g. 9/9/7). The entry bar is never touched.
 */
export function buyCapToday(args: {
  rules: Rules;
  sessions: Session[];
  today: string;
  boughtThisWeekBeforeToday: number;
}): number {
  const { rules, sessions, today, boughtThisWeekBeforeToday } = args;
  const left = tradingDaysLeftInWeek(sessions, today);
  if (left === 0 && rules.flatten_on_last_day_of_week) return 0;
  const planned = rules.planned_buys_by_days_left[String(Math.min(left, 4))] ?? 0;
  // remaining buy days = today + following days that still allow buys (the last day of week does not)
  const buyDaysLeft = rules.flatten_on_last_day_of_week ? left : left + 1;
  const remaining = Math.max(0, rules.weekly_buy_target - boughtThisWeekBeforeToday);
  const spread = buyDaysLeft > 0 ? Math.ceil(remaining / buyDaysLeft) : 0;
  return Math.max(0, Math.min(rules.max_buys_per_day, Math.max(planned, spread), remaining));
}

/** Key moments of a session, all derived from the calendar plus rules. */
export function sessionMoments(st: SessionTimes, rules: Rules) {
  return {
    exitAt: addMinutes(st.openUtc, rules.exit_offset_min),
    entryFrom: addMinutes(st.openUtc, rules.entry_offset_min),
    buyCutoff: minUtc(zonedToUtc(st.date, rules.buy_cutoff_et, ET), addMinutes(st.closeUtc, -60)),
    sameDayExitAt: addMinutes(st.closeUtc, -30),     // safety net and "hold max one day"
    closeTasksAt: addMinutes(st.closeUtc, 15),
  };
}

function minUtc(a: Date, b: Date): Date { return a < b ? a : b; }
