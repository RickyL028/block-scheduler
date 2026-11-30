import { CLASS_CATEGORY_ID } from '../src/constants';
import { parseTime } from '../src/model/dates';
import { defaultData } from '../src/model/migrate';
import type { Moment, OneTimeBlock, Routine, SchedulerData } from '../src/model/types';

/** Monday 26 Oct 2026 starts a Week A in every test. */
export const WEEK_A_START = '2026-10-26';
export const THIS_WEEK = { start: '2026-10-26', end: '2026-11-01' };
export const LAST_WEEK = { start: '2026-10-19', end: '2026-10-25' };
export const NEXT_WEEK = { start: '2026-11-02', end: '2026-11-08' };

export function makeData(partial: Partial<SchedulerData> = {}): SchedulerData {
	const base = defaultData(WEEK_A_START);
	return { ...base, settings: { ...base.settings, weekAStart: WEEK_A_START }, ...partial };
}

export function at(date: string, time: string): Moment {
	const minute = parseTime(time);
	if (minute === null) throw new Error(`bad time ${time}`);
	return { date, minute };
}

export function oneTime(partial: Partial<OneTimeBlock> & { id: string }): OneTimeBlock {
	return {
		title: partial.id,
		categoryId: 'deep',
		duration: 60,
		date: '2026-10-27',
		start: 9 * 60,
		moved: null,
		done: false,
		finishBy: 'week',
		allowSplit: false,
		...partial,
	};
}

export function routine(partial: Partial<Routine> & { id: string }): Routine {
	return {
		title: partial.id,
		categoryId: 'steady',
		duration: 60,
		start: 9 * 60,
		days: [],
		finishBy: 'next',
		allowSplit: false,
		...partial,
	};
}

export function classRoutine(partial: Partial<Routine> & { id: string }): Routine {
	return routine({ categoryId: CLASS_CATEGORY_ID, ...partial });
}
