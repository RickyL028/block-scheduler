/**
 * Calendar helpers. Dates are local "YYYY-MM-DD" strings and times are minutes since
 * midnight. Day arithmetic goes through UTC day numbers, so daylight-saving changes
 * never shift a date.
 */
import type { DateStr, Minutes, Moment } from './types';

const MS_PER_DAY = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const WEEKDAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const WEEKDAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad2(n: number): string {
	return String(n).padStart(2, '0');
}

/** Days since 1970-01-01 for a calendar date. */
export function toDayNumber(date: DateStr): number {
	const m = DATE_RE.exec(date);
	if (!m) throw new Error(`Invalid date: ${date}`);
	return Math.round(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / MS_PER_DAY);
}

export function fromDayNumber(day: number): DateStr {
	const d = new Date(day * MS_PER_DAY);
	return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function isValidDate(date: string): boolean {
	return DATE_RE.test(date) && fromDayNumber(toDayNumber(date)) === date;
}

export function addDays(date: DateStr, days: number): DateStr {
	return fromDayNumber(toDayNumber(date) + days);
}

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: DateStr, to: DateStr): number {
	return toDayNumber(to) - toDayNumber(from);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(date: DateStr): number {
	// 1970-01-01 was a Thursday (index 3).
	return (((toDayNumber(date) + 3) % 7) + 7) % 7;
}

/** The Monday of the week containing `date`. */
export function startOfWeek(date: DateStr): DateStr {
	return addDays(date, -weekdayIndex(date));
}

/** The Sunday of the week containing `date`. */
export function endOfWeek(date: DateStr): DateStr {
	return addDays(startOfWeek(date), 6);
}

export function dateRange(start: DateStr, end: DateStr): DateStr[] {
	const out: DateStr[] = [];
	for (let d = toDayNumber(start), last = toDayNumber(end); d <= last; d++) out.push(fromDayNumber(d));
	return out;
}

export function minDate(a: DateStr, b: DateStr): DateStr {
	return a <= b ? a : b;
}

/** Local calendar date of a JS Date. */
export function toDateStr(d: Date): DateStr {
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function nowMoment(d: Date = new Date()): Moment {
	return { date: toDateStr(d), minute: d.getHours() * 60 + d.getMinutes() };
}

/** Negative if a is before b, 0 if equal, positive if after. */
export function compareMoments(a: Moment, b: Moment): number {
	if (a.date !== b.date) return a.date < b.date ? -1 : 1;
	return a.minute - b.minute;
}

/** 545 → "09:05". 1440 → "24:00". */
export function formatTime(minutes: Minutes): string {
	return `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
}

/** "09:05" → 545. Returns null for anything that isn't a valid HH:MM. */
export function parseTime(text: string): Minutes | null {
	const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
	if (!m) return null;
	const h = Number(m[1]);
	const min = Number(m[2]);
	if (h > 23 || min > 59) return null;
	return h * 60 + min;
}

/** 90 → "1h 30m", 45 → "45m", 120 → "2h". */
export function formatDuration(minutes: Minutes): string {
	const h = Math.floor(minutes / 60);
	const m = minutes % 60;
	if (h && m) return `${h}h ${m}m`;
	return h ? `${h}h` : `${m}m`;
}

/**
 * Parses a length typed by hand: "75", "75m", "1h", "1h 15m", "1h15", "1:15", "1.5h".
 * Returns minutes, or null if the text isn't a length.
 */
export function parseDuration(text: string): Minutes | null {
	const t = text.trim().toLowerCase().replace(/\s+/g, '');
	if (!t) return null;
	let m: RegExpExecArray | null;
	if ((m = /^(\d+)m?$/.exec(t))) return Number(m[1]);
	if ((m = /^(\d+):(\d{2})$/.exec(t))) return Number(m[1]) * 60 + Number(m[2]);
	if ((m = /^(\d+(?:\.\d+)?)h$/.exec(t))) return Math.round(Number(m[1]) * 60);
	if ((m = /^(\d+)h(\d+)m?$/.exec(t))) return Number(m[1]) * 60 + Number(m[2]);
	return null;
}

function monthDay(date: DateStr): { month: string; day: number; year: number } {
	const [y, m, d] = date.split('-').map(Number);
	return { month: MONTHS_SHORT[(m ?? 1) - 1] ?? '', day: d ?? 1, year: y ?? 1970 };
}

/** Day of the month, e.g. 26. */
export function dayOfMonth(date: DateStr): number {
	return monthDay(date).day;
}

/** Week title: "Oct 26 – Nov 1, 2026", "Nov 2 – 8, 2026", "Dec 28, 2026 – Jan 3, 2027". */
export function formatWeekRange(weekStart: DateStr): string {
	const a = monthDay(weekStart);
	const b = monthDay(addDays(weekStart, 6));
	if (a.year !== b.year) return `${a.month} ${a.day}, ${a.year} – ${b.month} ${b.day}, ${b.year}`;
	if (a.month !== b.month) return `${a.month} ${a.day} – ${b.month} ${b.day}, ${b.year}`;
	return `${a.month} ${a.day} – ${b.day}, ${b.year}`;
}

/** "Thu, Nov 5". */
export function formatDateShort(date: DateStr): string {
	const { month, day } = monthDay(date);
	return `${WEEKDAYS_SHORT[weekdayIndex(date)] ?? ''}, ${month} ${day}`;
}

/** "Thu 5": compact day label used on chips. */
export function formatDayAndNumber(date: DateStr): string {
	return `${WEEKDAYS_SHORT[weekdayIndex(date)] ?? ''} ${dayOfMonth(date)}`;
}
