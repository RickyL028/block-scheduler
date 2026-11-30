import { describe, expect, it } from 'vitest';
import { addDays, startOfWeek } from '../src/model/dates';
import { moveBlock, setDone, skipOccurrence, splitBlock } from '../src/model/mutations';
import { displayTitle, dueMoment, resolveBlocks, showsGhost } from '../src/model/schedule';
import type { BlockRef, ResolvedBlock, SchedulerData } from '../src/model/types';
import { at, classRoutine, LAST_WEEK, makeData, NEXT_WEEK, oneTime, routine, THIS_WEEK, WEEK_A_START } from './helpers';

const TUE = '2026-10-27';
const WED = '2026-10-28';
const THU = '2026-10-29';

function find(list: ResolvedBlock[], key: string): ResolvedBlock | undefined {
	return list.find((e) => e.key === key);
}

function weekOf(date: string) {
	const start = startOfWeek(date);
	return { start, end: addDays(start, 6) };
}

describe('block states', () => {
	it('goes upcoming → in progress → missed as time passes', () => {
		const data = makeData({ blocks: [oneTime({ id: 'b', date: TUE, start: 9 * 60, duration: 90 })] });
		const state = (time: string, date = TUE) => resolveBlocks(data, THIS_WEEK, at(date, time)).grid[0]?.state;
		expect(state('08:59')).toBe('upcoming');
		expect(state('09:00')).toBe('in-progress');
		expect(state('10:29')).toBe('in-progress');
		expect(state('10:30')).toBe('missed');
		expect(state('00:00', WED)).toBe('missed');
	});

	it('is done whenever the block is marked done', () => {
		const data = makeData({ blocks: [oneTime({ id: 'b', date: TUE, done: true })] });
		expect(resolveBlocks(data, THIS_WEEK, at(TUE, '08:00')).grid[0]?.state).toBe('done');
		expect(resolveBlocks(data, THIS_WEEK, at(THU, '08:00')).grid[0]?.state).toBe('done');
	});

	it('never marks a class missed: once it has ended it counts as done', () => {
		const data = makeData({ routines: [classRoutine({ id: 'maths', days: [1], start: 600, duration: 60 })] });
		const entry = (time: string, date = TUE) => resolveBlocks(data, THIS_WEEK, at(date, time)).grid[0];
		expect(entry('09:00')?.state).toBe('upcoming');
		expect(entry('10:30')?.state).toBe('in-progress');
		expect(entry('11:00')?.state).toBe('done');
		expect(entry('09:00', '2026-11-30')?.state).toBe('done');
		expect(entry('11:00')?.fixed).toBe(true);
		// A Tuesday only: nothing in Week B.
		expect(resolveBlocks(data, NEXT_WEEK, at(TUE, '09:00')).grid).toHaveLength(0);
	});

	it('never marks an auto-done category missed, but it can still be done early', () => {
		const data = makeData({
			blocks: [oneTime({ id: 'b', categoryId: 'light', date: TUE, start: 9 * 60 })],
			routines: [routine({ id: 'r', categoryId: 'recovery', days: [1], start: 12 * 60 })],
		});
		const states = (time: string) => resolveBlocks(data, THIS_WEEK, at(TUE, time)).grid.map((e) => e.state);
		expect(states('08:00')).toEqual(['upcoming', 'upcoming']);
		expect(states('09:30')).toEqual(['in-progress', 'upcoming']);
		expect(states('11:00')).toEqual(['done', 'upcoming']);
		expect(states('14:00')).toEqual(['done', 'done']);
		expect(resolveBlocks(data, THIS_WEEK, at(TUE, '08:00')).grid.every((e) => e.autoDone && !e.fixed)).toBe(true);

		setDone(data, { kind: 'routine', routineId: 'r', date: TUE }, true);
		expect(states('08:00')).toEqual(['upcoming', 'done']);
	});

	it('follows the category setting, so turning auto-done off makes old blocks missed again', () => {
		const data = makeData({ blocks: [oneTime({ id: 'b', categoryId: 'light', date: TUE, start: 9 * 60 })] });
		data.categories.find((c) => c.id === 'light')!.autoDone = false;
		expect(resolveBlocks(data, THIS_WEEK, at(TUE, '11:00')).grid[0]?.state).toBe('missed');
	});

	it('counts an unplaced auto-done block as done once its day has passed', () => {
		const data = makeData({
			blocks: [
				oneTime({ id: 'light', categoryId: 'light', date: TUE, start: null }),
				oneTime({ id: 'deep', categoryId: 'deep', date: TUE, start: null }),
			],
		});
		const strip = resolveBlocks(data, THIS_WEEK, at(WED, '08:00')).strip;
		expect(strip.map((e) => [e.key, e.state])).toEqual([
			['o:deep', 'missed'],
			['o:light', 'done'],
		]);
		// Done, so it isn't carried into later weeks either.
		expect(resolveBlocks(data, NEXT_WEEK, at(WED, '08:00')).strip.map((e) => e.key)).toEqual(['o:deep']);
	});
});

describe('titles', () => {
	it('shows the category name for untitled blocks and routines', () => {
		const data = makeData({
			blocks: [oneTime({ id: 'b', title: '', categoryId: 'focused' }), oneTime({ id: 'c', title: 'Essay', start: 600 })],
			routines: [classRoutine({ id: 'k', title: '  ', days: [1], start: 700 })],
		});
		const titles = resolveBlocks(data, THIS_WEEK, at(TUE, '08:00')).grid.map((e) => e.title);
		expect(titles).toEqual(['Focused', 'Essay', 'Class']);
		expect(displayTitle(data, '', 'gone')).toBe('Untitled');
	});
});

describe('routine instances', () => {
	it('gives each date its own instance, and completing one affects only that one', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [0, 1, 2, 3, 4], start: 7 * 60, duration: 30 })] });
		setDone(data, { kind: 'routine', routineId: 'r', date: TUE }, true);
		const grid = resolveBlocks(data, THIS_WEEK, at(WED, '12:00')).grid;
		expect(grid.map((e) => [e.date, e.state])).toEqual([
			['2026-10-26', 'missed'],
			[TUE, 'done'],
			[WED, 'missed'],
			[THU, 'upcoming'],
			['2026-10-30', 'upcoming'],
		]);
		expect(new Set(grid.map((e) => e.key)).size).toBe(5);
	});

	it('does not generate instances before the routine start date', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [0, 1, 2], from: TUE })] });
		const grid = resolveBlocks(data, THIS_WEEK, at(TUE, '08:00')).grid;
		expect(grid.map((e) => e.date)).toEqual([TUE, WED]);
	});

	it('removes only the skipped occurrence', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [1, 2] })] });
		skipOccurrence(data, { kind: 'routine', routineId: 'r', date: TUE });
		const grid = resolveBlocks(data, THIS_WEEK, at('2026-10-26', '08:00')).grid;
		expect(grid.map((e) => e.date)).toEqual([WED]);
	});
});

describe('moved blocks', () => {
	const tueRef: BlockRef = { kind: 'routine', routineId: 'r', date: TUE };

	it('shows the block at its new slot and a ghost at the original slot', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [1], start: 540 })] });
		moveBlock(data, tueRef, { date: THU, start: 14 * 60 });
		const grid = resolveBlocks(data, THIS_WEEK, at(TUE, '08:00')).grid;
		expect(grid).toHaveLength(2);
		const ghost = find(grid, 'r:r:2026-10-27#ghost');
		const block = find(grid, 'r:r:2026-10-27');
		expect(ghost).toMatchObject({ state: 'moved', date: TUE, start: 540, movedTo: { date: THU, start: 840 } });
		expect(block).toMatchObject({ state: 'upcoming', date: THU, start: 840, movedFrom: { date: TUE, start: 540 } });
	});

	it('only affects that instance of the routine', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [1, 8], start: 540 })] }); // A Tue, B Tue
		moveBlock(data, tueRef, { date: THU, start: 840 });
		const next = resolveBlocks(data, NEXT_WEEK, at(TUE, '08:00')).grid;
		expect(next).toHaveLength(1);
		expect(next[0]).toMatchObject({ date: '2026-11-03', start: 540, movedFrom: null });
	});

	it('splits ghost and block across a week boundary', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [6], start: 600 })] }); // A Sunday
		moveBlock(data, { kind: 'routine', routineId: 'r', date: '2026-11-01' }, { date: '2026-11-02', start: 600 });
		const now = at(TUE, '08:00');

		const thisWeek = resolveBlocks(data, THIS_WEEK, now).grid;
		expect(thisWeek.map((e) => e.state)).toEqual(['moved']);
		expect(thisWeek[0]?.movedTo).toEqual({ date: '2026-11-02', start: 600 });

		const nextWeek = resolveBlocks(data, NEXT_WEEK, now).grid;
		expect(nextWeek.map((e) => [e.date, e.state])).toEqual([['2026-11-02', 'upcoming']]);
	});

	it('finds instances moved in from far outside the range', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [0], start: 540 })] }); // A Monday
		moveBlock(data, { kind: 'routine', routineId: 'r', date: '2026-10-26' }, { date: '2026-11-30', start: 600 });
		const range = { start: '2026-11-30', end: '2026-12-06' };
		const grid = resolveBlocks(data, range, at('2026-11-30', '08:00')).grid;
		expect(find(grid, 'r:r:2026-10-26')).toMatchObject({ date: '2026-11-30', start: 600, state: 'upcoming' });

		// If the routine no longer runs on the original date, the stale move is ignored.
		data.routines[0]!.days = [1];
		expect(find(resolveBlocks(data, range, at('2026-11-30', '08:00')).grid, 'r:r:2026-10-26')).toBeUndefined();
	});

	it('leaves no ghost for a same-day nudge that still overlaps', () => {
		const data = makeData({ blocks: [oneTime({ id: 'b', date: TUE, start: 540, duration: 60 })] });
		moveBlock(data, { kind: 'oneTime', id: 'b' }, { date: TUE, start: 570 });
		let grid = resolveBlocks(data, THIS_WEEK, at(TUE, '08:00')).grid;
		expect(grid).toHaveLength(1);
		expect(grid[0]?.movedFrom).toEqual({ date: TUE, start: 540 });

		moveBlock(data, { kind: 'oneTime', id: 'b' }, { date: TUE, start: 600 });
		grid = resolveBlocks(data, THIS_WEEK, at(TUE, '08:00')).grid;
		expect(grid.map((e) => e.state)).toEqual(['moved', 'upcoming']);
	});

	it('clears the move when dragged back to the original slot', () => {
		const data = makeData({ blocks: [oneTime({ id: 'b', date: TUE, start: 540 })] });
		moveBlock(data, { kind: 'oneTime', id: 'b' }, { date: THU, start: 540 });
		moveBlock(data, { kind: 'oneTime', id: 'b' }, { date: TUE, start: 540 });
		const grid = resolveBlocks(data, THIS_WEEK, at(TUE, '08:00')).grid;
		expect(grid).toHaveLength(1);
		expect(grid[0]).toMatchObject({ date: TUE, movedFrom: null, movedTo: null });
	});

	it('keeps the ghost after the moved block is done', () => {
		const data = makeData({ blocks: [oneTime({ id: 'b', date: TUE, start: 540 })] });
		moveBlock(data, { kind: 'oneTime', id: 'b' }, { date: WED, start: 540 });
		setDone(data, { kind: 'oneTime', id: 'b' }, true);
		const grid = resolveBlocks(data, THIS_WEEK, at(THU, '08:00')).grid;
		expect(grid.map((e) => [e.date, e.state])).toEqual([
			[TUE, 'moved'],
			[WED, 'done'],
		]);
	});

	it('turns a missed block back into upcoming once it is rescheduled', () => {
		const data = makeData({ blocks: [oneTime({ id: 'b', date: '2026-10-26', start: 540 })] });
		const now = at(TUE, '10:00');
		expect(resolveBlocks(data, THIS_WEEK, now).grid[0]?.state).toBe('missed');
		moveBlock(data, { kind: 'oneTime', id: 'b' }, { date: WED, start: 840 });
		const grid = resolveBlocks(data, THIS_WEEK, now).grid;
		expect(grid.map((e) => [e.date, e.state])).toEqual([
			['2026-10-26', 'moved'],
			[WED, 'upcoming'],
		]);
	});
});

describe('unplaced strip', () => {
	const data = makeData({
		blocks: [
			oneTime({ id: 'today', date: TUE, start: null }),
			oneTime({ id: 'lastWeek', date: '2026-10-21', start: null }),
			oneTime({ id: 'lastWeekDone', date: '2026-10-20', start: null, done: true }),
			oneTime({ id: 'nextWeek', date: '2026-11-04', start: null }),
		],
	});
	const now = at(TUE, '10:00');
	const keys = (range: { start: string; end: string }) => {
		const res = resolveBlocks(data, range, now);
		expect(res.grid).toHaveLength(0);
		return res.strip.map((e) => `${e.key}=${e.state}`);
	};

	it('holds this week’s unplaced blocks plus earlier ones that are not done', () => {
		expect(keys(THIS_WEEK)).toEqual(['o:lastWeek=missed', 'o:today=upcoming']);
	});

	it('shows a past week’s own unplaced blocks, including done ones', () => {
		expect(keys(LAST_WEEK)).toEqual(['o:lastWeekDone=done', 'o:lastWeek=missed']);
	});

	it('carries unfinished unplaced blocks into future weeks', () => {
		expect(keys(NEXT_WEEK)).toEqual(['o:lastWeek=missed', 'o:today=upcoming', 'o:nextWeek=upcoming']);
	});
});

describe('must finish by', () => {
	it('computes the due moment for each rule', () => {
		const r = routine({ id: 'r', days: [3, 10], start: 540 }); // every Thursday
		expect(dueMoment('day', TUE, undefined, WEEK_A_START)).toEqual({ date: TUE, minute: 1440 });
		expect(dueMoment('week', TUE, undefined, WEEK_A_START)).toEqual({ date: '2026-11-01', minute: 1440 });
		expect(dueMoment('next', '2026-10-22', r, WEEK_A_START)).toEqual({ date: THU, minute: 540 });
		// "next" without a routine falls back to end of week.
		expect(dueMoment('next', TUE, undefined, WEEK_A_START)).toEqual({ date: '2026-11-01', minute: 1440 });
	});

	it('carries a missed routine instance into this week until its next occurrence', () => {
		const data = makeData({
			routines: [routine({ id: 'r', days: [3, 10], start: 540, finishBy: 'next', from: '2026-10-01' })],
		});
		const before = at(TUE, '10:00');
		const thisWeek = resolveBlocks(data, THIS_WEEK, before);
		expect(thisWeek.strip.map((e) => [e.key, e.state, e.carried, e.pastDue])).toEqual([
			['r:r:2026-10-22', 'missed', true, false],
		]);
		expect(thisWeek.grid.map((e) => [e.date, e.state])).toEqual([[THU, 'upcoming']]);
		// In its own (past) week it is shown at its slot instead.
		const lastWeek = resolveBlocks(data, LAST_WEEK, before);
		expect(lastWeek.strip).toHaveLength(0);
		expect(lastWeek.grid[0]).toMatchObject({ date: '2026-10-22', state: 'missed', pastDue: false });

		// Once the next occurrence starts it stays flagged at its own slot, and is not deleted.
		const after = at(THU, '09:00');
		expect(resolveBlocks(data, THIS_WEEK, after).strip).toHaveLength(0);
		expect(resolveBlocks(data, LAST_WEEK, after).grid[0]).toMatchObject({ state: 'missed', pastDue: true });
	});

	it('uses the rule to decide how long a missed block is carried forward', () => {
		const data = makeData({
			blocks: [
				oneTime({ id: 'day', date: '2026-10-26', start: 540, finishBy: 'day' }),
				oneTime({ id: 'week', date: '2026-10-26', start: 600, finishBy: 'week' }),
			],
		});
		const now = at(TUE, '10:00');
		const thisWeek = resolveBlocks(data, THIS_WEEK, now).grid;
		expect(find(thisWeek, 'o:day')).toMatchObject({ state: 'missed', pastDue: true });
		expect(find(thisWeek, 'o:week')).toMatchObject({ state: 'missed', pastDue: false });

		const nextWeek = resolveBlocks(data, NEXT_WEEK, now);
		expect(nextWeek.strip.map((e) => e.key)).toEqual(['o:week']);
	});

	it('only carries into the current week or later, never into weeks already over', () => {
		// A Monday only, so the next occurrence is 14 days later.
		const data = makeData({
			routines: [routine({ id: 'r', days: [0], start: 540, finishBy: 'next', from: '2026-10-01' })],
		});
		const now = at('2026-10-21', '10:00');
		expect(resolveBlocks(data, { start: '2026-10-13', end: '2026-10-19' }, now).strip).toHaveLength(0);
		expect(resolveBlocks(data, LAST_WEEK, now).strip.map((e) => e.key)).toEqual(['r:r:2026-10-12']);
	});
});

describe('minutes can’t vanish', () => {
	it('shows every unfinished block with its full length somewhere', () => {
		const data: SchedulerData = makeData({
			blocks: [
				oneTime({ id: 'a', date: '2026-10-26', start: 480, duration: 45 }),
				oneTime({ id: 'b', date: TUE, start: null, duration: 120 }),
				oneTime({ id: 'c', date: '2026-10-20', start: 600, duration: 90, moved: { date: '2026-11-03', start: 600 } }),
				oneTime({ id: 'd', date: THU, start: 1320, duration: 120 }),
				oneTime({ id: 'e', date: '2026-10-31', start: 420, duration: 30, moved: { date: '2026-10-31', start: 435 } }),
			],
		});
		const now = at(TUE, '12:00');
		for (const block of data.blocks) {
			const where = block.moved ?? (block.start === null ? null : { date: block.date, start: block.start });
			const res = resolveBlocks(data, where ? weekOf(where.date) : THIS_WEEK, now);
			const shown = (where ? res.grid : res.strip).filter((e) => e.key === `o:${block.id}` && e.state !== 'moved');
			expect(shown, block.id).toHaveLength(1);
			expect(shown[0]?.duration).toBe(block.duration);
			expect(shown[0]?.date).toBe(where?.date ?? block.date);
		}
	});

	it('splitting a routine instance keeps its total length', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [1], start: 540, duration: 150, allowSplit: true })] });
		let n = 0;
		const ids = splitBlock(data, { kind: 'routine', routineId: 'r', date: TUE }, () => `p${++n}`);
		expect(ids).toEqual(['p1', 'p2']);
		const grid = resolveBlocks(data, THIS_WEEK, at('2026-10-26', '08:00')).grid;
		expect(grid.map((e) => [e.key, e.start, e.duration])).toEqual([
			['o:p1', 540, 75],
			['o:p2', 615, 75],
		]);
		expect(grid.reduce((sum, e) => sum + e.duration, 0)).toBe(150);
		// Pieces keep the routine's "before next occurrence" deadline.
		expect(grid[1]?.due).toEqual({ date: '2026-11-10', minute: 540 });
	});
});

describe('showsGhost', () => {
	it('shows for a day change and for non-overlapping same-day moves only', () => {
		expect(showsGhost({ date: TUE, start: 540 }, { date: WED, start: 540 }, 60)).toBe(true);
		expect(showsGhost({ date: TUE, start: 540 }, { date: TUE, start: 585 }, 60)).toBe(false);
		expect(showsGhost({ date: TUE, start: 540 }, { date: TUE, start: 600 }, 60)).toBe(true);
		expect(showsGhost({ date: TUE, start: 540 }, { date: TUE, start: 480 }, 60)).toBe(true);
	});
});
