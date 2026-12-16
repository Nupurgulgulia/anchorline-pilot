/** Time helpers. Market times are US Eastern; report times are IST. No fixed dates anywhere. */

export const ET = "America/New_York";
export const IST = "Asia/Kolkata";

/** Offset in minutes of `tz` from UTC at instant `d` (e.g. ET in winter = -300). */
export function tzOffsetMin(d: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - d.getTime()) / 60000);
}

/** Wall-clock date + "HH:MM" in `tz` -> UTC Date (handles DST). */
export function zonedToUtc(date: string, hhmm: string, tz: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  const off1 = tzOffsetMin(guess, tz);
  const t = new Date(guess.getTime() - off1 * 60000);
  const off2 = tzOffsetMin(t, tz);
  return off2 === off1 ? t : new Date(guess.getTime() - off2 * 60000);
}

/** YYYY-MM-DD of instant `d` in `tz`. */
export function dateIn(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** "HH:MM" of instant `d` in `tz`. */
export function timeIn(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(d);
}

export function addMinutes(d: Date, min: number): Date {
  return new Date(d.getTime() + min * 60000);
}

export function fmtIst(d: Date): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: IST, dateStyle: "medium", timeStyle: "short" }).format(d) + " IST";
}

/**
 * A DATE column as "YYYY-MM-DD". The database driver returns DATE values from `SELECT *` as JS Date objects built at
 * local midnight, and String(date).slice(0, 10) then gives "Mon Dec 14" (which silently broke the day count). Strings pass through.
 */
export function dayStr(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const p = (n: number) => String(n).padStart(2, "0");
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v));
  return m ? m[1] : null;
}
