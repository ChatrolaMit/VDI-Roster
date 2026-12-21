/**
 * Time helpers. All instants are stored in UTC; every shift also stores its
 * Melbourne calendar date ("localDate", YYYY-MM-DD). Display uses DD/MM/YYYY.
 *
 * Only the built-in Intl time-zone database is used, so daylight saving rules
 * come from the platform and need no hand-maintained tables.
 */

export const TZ = "Australia/Melbourne";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const AU_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export class InvalidTimeError extends Error {}

/** Day numbers used everywhere: 1 = Monday … 7 = Sunday. */
export type DayNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const DAY_NAMES: Record<DayNumber, string> = {
  1: "Monday",
  2: "Tuesday",
  3: "Wednesday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
  7: "Sunday",
};
export const DAY_SHORT: Record<DayNumber, string> = {
  1: "Mon",
  2: "Tue",
  3: "Wed",
  4: "Thu",
  5: "Fri",
  6: "Sat",
  7: "Sun",
};

function parts(localDate: string): [number, number, number] {
  const m = ISO_DATE.exec(localDate);
  if (!m) throw new InvalidTimeError(`Invalid date "${localDate}"`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw new InvalidTimeError(`Invalid date "${localDate}"`);
  }
  return [y, mo, d];
}

export function isIsoDate(value: string): boolean {
  try {
    parts(value);
    return true;
  } catch {
    return false;
  }
}

export function isHHMM(value: string): boolean {
  return HHMM.test(value);
}

/** "2026-12-07" -> "07/12/2026" */
export function formatDate(localDate: string): string {
  const [y, m, d] = parts(localDate);
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
}

/** "7/12/2026" or "07/12/2026" -> "2026-12-07". Throws on anything else. */
export function parseAuDate(value: string): string {
  const m = AU_DATE.exec(value.trim());
  if (!m) throw new InvalidTimeError(`Use DD/MM/YYYY, not "${value}"`);
  const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  parts(iso);
  return iso;
}

/** Accepts either YYYY-MM-DD or DD/MM/YYYY. */
export function parseAnyDate(value: string): string {
  const v = value.trim();
  if (ISO_DATE.test(v)) {
    parts(v);
    return v;
  }
  return parseAuDate(v);
}

export function dayOfWeek(localDate: string): DayNumber {
  const [y, m, d] = parts(localDate);
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return (js === 0 ? 7 : js) as DayNumber;
}

export function addDays(localDate: string, days: number): string {
  const [y, m, d] = parts(localDate);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** Monday of the week containing localDate. */
export function mondayOf(localDate: string): string {
  return addDays(localDate, 1 - dayOfWeek(localDate));
}

const wallFormatter = new Intl.DateTimeFormat("en-AU", {
  timeZone: TZ,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Melbourne wall-clock parts of a UTC instant. */
function wallParts(instant: Date) {
  const p: Record<string, string> = {};
  for (const { type, value } of wallFormatter.formatToParts(instant)) p[type] = value;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
    second: Number(p.second),
  };
}

function wallAsUtcMs(instant: Date): number {
  const w = wallParts(instant);
  const [y, m, d] = parts(w.date);
  const [hh, mm] = w.time.split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh, mm, w.second);
}

/** Melbourne UTC offset in minutes at the given instant (600 or 660). */
export function melbourneOffsetMinutes(instant: Date): number {
  const ms = Math.floor(instant.getTime() / 1000) * 1000;
  return Math.round((wallAsUtcMs(new Date(ms)) - ms) / 60000);
}

/**
 * Convert a Melbourne date + "HH:mm" into a UTC instant.
 * - Times skipped when clocks go forward (e.g. 02:30 on the first Sunday of
 *   October) throw InvalidTimeError.
 * - Times that happen twice when clocks go back pick the first (earlier) one.
 */
export function melbourneToUtc(localDate: string, hhmm: string): Date {
  const [y, m, d] = parts(localDate);
  const t = HHMM.exec(hhmm);
  if (!t) throw new InvalidTimeError(`Invalid time "${hhmm}"`);
  const wall = Date.UTC(y, m - 1, d, Number(t[1]), Number(t[2]));
  const offsets = new Set([
    melbourneOffsetMinutes(new Date(wall - 14 * 3600_000)),
    melbourneOffsetMinutes(new Date(wall + 14 * 3600_000)),
  ]);
  const valid: number[] = [];
  for (const off of offsets) {
    const candidate = wall - off * 60_000;
    if (wallAsUtcMs(new Date(candidate)) === wall) valid.push(candidate);
  }
  if (valid.length === 0) {
    throw new InvalidTimeError(
      `${hhmm} on ${formatDate(localDate)} does not exist in Melbourne (clocks go forward)`,
    );
  }
  return new Date(Math.min(...valid));
}

/** UTC instant -> Melbourne { date: YYYY-MM-DD, time: HH:mm }. */
export function utcToMelbourne(instant: Date): { date: string; time: string } {
  const w = wallParts(instant);
  return { date: w.date, time: w.time };
}

/** "13:30" -> "1:30 pm" */
export function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** Today's date in Melbourne. */
export function todayInMelbourne(now: Date = new Date()): string {
  return utcToMelbourne(now).date;
}

/** Minutes between two UTC instants. */
export function minutesBetween(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 60000);
}

/**
 * Build UTC start/end for a shift. End may be on the same Melbourne date
 * only (shifts do not run past midnight); end must be after start.
 */
export function shiftInstants(localDate: string, start: string, end: string) {
  const s = melbourneToUtc(localDate, start);
  const e = melbourneToUtc(localDate, end);
  if (e.getTime() <= s.getTime()) {
    throw new InvalidTimeError(`End time ${end} must be after start time ${start}`);
  }
  return { start: s, end: e };
}
