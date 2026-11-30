/**
 * The two-week A/B cycle and routine instance generation.
 */
import { addDays, daysBetween, weekdayIndex } from './dates';
import type { DateStr, Routine } from './types';

export type WeekType = 0 | 1;

/** Week A (0) or Week B (1): floor(days since Week A start / 7) mod 2. Works before the start date too. */
export function weekType(date: DateStr, weekAStart: DateStr): WeekType {
	const weeks = Math.floor(daysBetween(weekAStart, date) / 7);
	return (((weeks % 2) + 2) % 2) as WeekType;
}

export function weekLabel(date: DateStr, weekAStart: DateStr): 'A' | 'B' {
	return weekType(date, weekAStart) === 0 ? 'A' : 'B';
}

/** Position in the 14-day cycle: 0–6 = Week A Mon–Sun, 7–13 = Week B Mon–Sun. */
export function cycleIndex(date: DateStr, weekAStart: DateStr): number {
	return weekType(date, weekAStart) * 7 + weekdayIndex(date);
}

/** Whether `routine` generates an instance on `date`. */
export function occursOn(routine: Routine, date: DateStr, weekAStart: DateStr): boolean {
	if (routine.from && date < routine.from) return false;
	return routine.days.includes(cycleIndex(date, weekAStart));
}

/** Every date in [from, to] (inclusive) on which `routine` has an instance. */
export function instanceDates(routine: Routine, from: DateStr, to: DateStr, weekAStart: DateStr): DateStr[] {
	const out: DateStr[] = [];
	const span = daysBetween(from, to);
	for (let i = 0; i <= span; i++) {
		const date = addDays(from, i);
		if (occursOn(routine, date, weekAStart)) out.push(date);
	}
	return out;
}

/** Key for per-instance changes: routine id + the instance's original date. */
export function overrideKey(routineId: string, date: DateStr): string {
	return `${routineId}:${date}`;
}

export function parseOverrideKey(key: string): { routineId: string; date: DateStr } | null {
	const m = /^(.+):(\d{4}-\d{2}-\d{2})$/.exec(key);
	return m && m[1] && m[2] ? { routineId: m[1], date: m[2] } : null;
}

/** The first date after `after` with an instance of `routine`, or null if it has no days. */
export function nextOccurrence(routine: Routine, after: DateStr, weekAStart: DateStr): DateStr | null {
	// The cycle repeats every 14 days, so looking 14 days ahead always finds the next one.
	for (let i = 1; i <= 14; i++) {
		const date = addDays(after, i);
		if (occursOn(routine, date, weekAStart)) return date;
	}
	return null;
}
