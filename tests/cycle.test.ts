import { describe, expect, it } from 'vitest';
import {
	cycleIndex,
	instanceDates,
	nextOccurrence,
	occursOn,
	overrideKey,
	parseOverrideKey,
	weekLabel,
	weekType,
} from '../src/model/cycle';
import { addDays } from '../src/model/dates';
import { routine, WEEK_A_START } from './helpers';

describe('weekType (Week A/B)', () => {
	const A = WEEK_A_START;

	it('is A for the first seven days, starting on the start date', () => {
		for (let i = 0; i < 7; i++) expect(weekType(addDays(A, i), A)).toBe(0);
	});

	it('flips to B exactly at the Sunday → Monday boundary', () => {
		expect(weekType('2026-11-01', A)).toBe(0); // Sunday, Week A
		expect(weekType('2026-11-02', A)).toBe(1); // Monday, Week B
		expect(weekType('2026-11-08', A)).toBe(1); // Sunday, Week B
		expect(weekType('2026-11-09', A)).toBe(0); // Monday, Week A again
	});

	it('works for dates before the start date (floor, not truncation)', () => {
		expect(weekType(addDays(A, -1), A)).toBe(1);
		expect(weekType(addDays(A, -7), A)).toBe(1);
		expect(weekType(addDays(A, -8), A)).toBe(0);
		expect(weekType(addDays(A, -14), A)).toBe(0);
	});

	it('stays aligned across months, years and DST changes', () => {
		expect(weekType(addDays(A, 7 * 51), A)).toBe(1);
		expect(weekType(addDays(A, 7 * 52), A)).toBe(0);
		// Mondays after the US (Mar 14) and EU (Mar 28) 2027 DST switches: 20 and 22 weeks in.
		expect(weekType('2027-03-15', A)).toBe(0);
		expect(weekType('2027-03-22', A)).toBe(1);
		expect(weekType('2027-03-29', A)).toBe(0);
		// 2027-04-04 is the Australian switch (Sunday of week 22).
		expect(weekType('2027-04-04', A)).toBe(0);
		expect(weekType('2027-04-05', A)).toBe(1);
	});

	it('labels weeks A and B', () => {
		expect(weekLabel('2026-10-27', A)).toBe('A');
		expect(weekLabel('2026-11-03', A)).toBe('B');
	});
});

describe('cycleIndex', () => {
	it('numbers Week A Mon–Sun 0–6 and Week B Mon–Sun 7–13', () => {
		expect(cycleIndex('2026-10-26', WEEK_A_START)).toBe(0);
		expect(cycleIndex('2026-11-01', WEEK_A_START)).toBe(6);
		expect(cycleIndex('2026-11-02', WEEK_A_START)).toBe(7);
		expect(cycleIndex('2026-11-08', WEEK_A_START)).toBe(13);
		expect(cycleIndex('2026-11-09', WEEK_A_START)).toBe(0);
	});
});

describe('routine instance generation', () => {
	it('generates one instance per matching date of the 14-day cycle', () => {
		// Week A Monday and Week B Friday.
		const r = routine({ id: 'r', days: [0, 11] });
		expect(instanceDates(r, '2026-10-26', '2026-11-22', WEEK_A_START)).toEqual([
			'2026-10-26', // A Mon
			'2026-11-06', // B Fri
			'2026-11-09', // A Mon
			'2026-11-20', // B Fri
		]);
	});

	it('handles routines that span the A/B week boundary (Sun A + Mon B)', () => {
		const r = routine({ id: 'r', days: [6, 7] });
		expect(instanceDates(r, '2026-10-26', '2026-11-08', WEEK_A_START)).toEqual(['2026-11-01', '2026-11-02']);
	});

	it('includes both range ends', () => {
		const r = routine({ id: 'r', days: [0, 6] });
		expect(instanceDates(r, '2026-10-26', '2026-11-01', WEEK_A_START)).toEqual(['2026-10-26', '2026-11-01']);
	});

	it('only generates from the routine start date on', () => {
		const daily = routine({ id: 'r', days: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], from: '2026-10-28' });
		expect(occursOn(daily, '2026-10-27', WEEK_A_START)).toBe(false);
		expect(occursOn(daily, '2026-10-28', WEEK_A_START)).toBe(true);
		expect(instanceDates(daily, '2026-10-26', '2026-11-01', WEEK_A_START)).toHaveLength(5);
	});

	it('finds the next occurrence, wrapping around the cycle', () => {
		const r = routine({ id: 'r', days: [3, 10] }); // A Thu, B Thu
		expect(nextOccurrence(r, '2026-10-29', WEEK_A_START)).toBe('2026-11-05');
		const once = routine({ id: 'r', days: [2] }); // A Wed only
		expect(nextOccurrence(once, '2026-10-28', WEEK_A_START)).toBe('2026-11-11');
		expect(nextOccurrence(routine({ id: 'r', days: [] }), '2026-10-28', WEEK_A_START)).toBeNull();
	});
});

describe('override keys', () => {
	it('round-trips routine id + date', () => {
		const key = overrideKey('abc123', '2026-10-27');
		expect(key).toBe('abc123:2026-10-27');
		expect(parseOverrideKey(key)).toEqual({ routineId: 'abc123', date: '2026-10-27' });
		expect(parseOverrideKey('nonsense')).toBeNull();
	});
});
