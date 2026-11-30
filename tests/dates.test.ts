import { describe, expect, it } from 'vitest';
import { CLASS_CATEGORY_ID } from '../src/constants';
import {
	addDays,
	endOfWeek,
	formatDuration,
	formatTime,
	formatWeekRange,
	isValidDate,
	parseDuration,
	parseTime,
	startOfWeek,
	weekdayIndex,
} from '../src/model/dates';
import { assignLanes } from '../src/model/layout';
import { migrate } from '../src/model/migrate';

describe('dates', () => {
	it('does day arithmetic across months, years and DST changes', () => {
		expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
		expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
		expect(addDays('2026-10-04', 1)).toBe('2026-10-05');
		expect(addDays('2027-03-28', -1)).toBe('2027-03-27');
		expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
	});

	it('uses Monday-first weeks', () => {
		expect(weekdayIndex('2026-10-26')).toBe(0);
		expect(weekdayIndex('2026-11-01')).toBe(6);
		expect(startOfWeek('2026-11-01')).toBe('2026-10-26');
		expect(startOfWeek('2026-10-26')).toBe('2026-10-26');
		expect(endOfWeek('2026-10-27')).toBe('2026-11-01');
	});

	it('validates dates', () => {
		expect(isValidDate('2026-10-27')).toBe(true);
		expect(isValidDate('2026-02-30')).toBe(false);
		expect(isValidDate('27/10/2026')).toBe(false);
	});

	it('formats the week title', () => {
		expect(formatWeekRange('2026-10-26')).toBe('Oct 26 – Nov 1, 2026');
		expect(formatWeekRange('2026-11-02')).toBe('Nov 2 – 8, 2026');
		expect(formatWeekRange('2026-12-28')).toBe('Dec 28, 2026 – Jan 3, 2027');
	});

	it('parses and formats times and lengths', () => {
		expect(formatTime(545)).toBe('09:05');
		expect(formatTime(1440)).toBe('24:00');
		expect(parseTime('9:05')).toBe(545);
		expect(parseTime('24:00')).toBeNull();
		expect(formatDuration(45)).toBe('45m');
		expect(formatDuration(60)).toBe('1h');
		expect(formatDuration(90)).toBe('1h 30m');
		for (const [text, minutes] of [
			['75', 75],
			['75m', 75],
			['1h', 60],
			['1h 15m', 75],
			['1h15', 75],
			['1:15', 75],
			['1.5h', 90],
		] as const) {
			expect(parseDuration(text), text).toBe(minutes);
		}
		expect(parseDuration('soon')).toBeNull();
	});
});

describe('assignLanes', () => {
	it('puts overlapping entries side by side and leaves others full width', () => {
		const lanes = assignLanes([
			{ key: 'a', start: 540, end: 600 },
			{ key: 'b', start: 570, end: 630 },
			{ key: 'c', start: 600, end: 660 },
			{ key: 'd', start: 700, end: 760 },
		]);
		expect(lanes.get('a')).toEqual({ lane: 0, lanes: 2 });
		expect(lanes.get('b')).toEqual({ lane: 1, lanes: 2 });
		expect(lanes.get('c')).toEqual({ lane: 0, lanes: 2 });
		expect(lanes.get('d')).toEqual({ lane: 0, lanes: 1 });
	});
});

describe('migrate', () => {
	it('fills defaults for a fresh install', () => {
		const data = migrate(null, '2026-10-27');
		expect(data.version).toBe(3);
		expect(data.settings).toEqual({ weekAStart: '2026-10-26', dayStartHour: 7, dayEndHour: 23 });
		expect(data.categories.map((c) => c.name)).toEqual(['Deep', 'Focused', 'Steady', 'Light', 'Class', 'Recovery']);
	});

	it('repairs bad settings and restores the class category', () => {
		const data = migrate(
			{
				settings: { weekAStart: 'nope', dayStartHour: 20, dayEndHour: 9 },
				categories: [{ id: 'x', name: 'X', color: '#000000' }],
			},
			'2026-10-27',
		);
		expect(data.settings).toEqual({ weekAStart: '2026-10-26', dayStartHour: 20, dayEndHour: 21 });
		expect(data.categories.map((c) => c.id)).toEqual(['x', CLASS_CATEGORY_ID]);
	});

	it('makes Light, Class and Recovery auto-done when upgrading from v1, and keeps explicit choices', () => {
		const data = migrate(
			{
				version: 1,
				categories: [
					{ id: 'deep', name: 'Deep', color: '#ff7a66' },
					{ id: 'light', name: 'Light', color: '#b3bccb' },
					{ id: CLASS_CATEGORY_ID, name: 'Class', color: '#86a6ff' },
					{ id: 'recovery', name: 'Recovery', color: '#a3d977', autoDone: false },
					{ id: 'mine', name: 'Mine', color: '#000000', autoDone: true },
				],
			},
			'2026-10-27',
		);
		expect(data.version).toBe(3);
		expect(data.categories.map((c) => [c.id, c.autoDone])).toEqual([
			['deep', false],
			['light', true],
			[CLASS_CATEGORY_ID, true],
			['recovery', false],
			['mine', true],
		]);
	});
});
