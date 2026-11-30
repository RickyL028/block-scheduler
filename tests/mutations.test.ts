import { describe, expect, it } from 'vitest';
import { CLASS_CATEGORY_ID } from '../src/constants';
import {
	applyDraftToBlock,
	createFromDraft,
	deleteRoutine,
	moveBlock,
	removeCycleDay,
	removeWeekday,
	replanBlock,
	replanRoutine,
	resetMove,
	resizeBlock,
	skipOccurrence,
	splitBlock,
	splitLengths,
	toggleDone,
	type BlockDraft,
} from '../src/model/mutations';
import { makeData, oneTime, routine } from './helpers';

const TUE = '2026-10-27';
const THU = '2026-10-29';

function draft(partial: Partial<BlockDraft> = {}): BlockDraft {
	return {
		kind: 'oneTime',
		title: 'Essay',
		categoryId: 'deep',
		duration: 60,
		date: TUE,
		start: 540,
		days: [],
		finishBy: 'week',
		allowSplit: false,
		...partial,
	};
}

describe('moveBlock', () => {
	it('records a move for a placed one-time block and clears it when moved back', () => {
		const data = makeData({ blocks: [oneTime({ id: 'b', date: TUE, start: 540 })] });
		moveBlock(data, { kind: 'oneTime', id: 'b' }, { date: THU, start: 600 });
		expect(data.blocks[0]).toMatchObject({ date: TUE, start: 540, moved: { date: THU, start: 600 } });
		moveBlock(data, { kind: 'oneTime', id: 'b' }, { date: TUE, start: 540 });
		expect(data.blocks[0]?.moved).toBeNull();
	});

	it('plans an unplaced block where it is dropped, without leaving a ghost', () => {
		const data = makeData({ blocks: [oneTime({ id: 'b', date: TUE, start: null })] });
		moveBlock(data, { kind: 'oneTime', id: 'b' }, { date: THU, start: 600 });
		expect(data.blocks[0]).toMatchObject({ date: THU, start: 600, moved: null });
	});

	it('stores routine moves per instance, keyed by routine id + date', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [1, 3], start: 540 })] });
		moveBlock(data, { kind: 'routine', routineId: 'r', date: TUE }, { date: '2026-10-28', start: 540 });
		expect(data.overrides).toEqual({ 'r:2026-10-27': { moved: { date: '2026-10-28', start: 540 } } });
		resetMove(data, { kind: 'routine', routineId: 'r', date: TUE });
		expect(data.overrides).toEqual({});
	});
});

describe('done, skip, delete', () => {
	it('toggles done per routine instance and drops empty overrides', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [1, 3] })] });
		const ref = { kind: 'routine', routineId: 'r', date: TUE } as const;
		toggleDone(data, ref);
		expect(data.overrides).toEqual({ 'r:2026-10-27': { done: true } });
		toggleDone(data, ref);
		expect(data.overrides).toEqual({});
	});

	it('skipping an occurrence clears its move and done state', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [1] })] });
		const ref = { kind: 'routine', routineId: 'r', date: TUE } as const;
		moveBlock(data, ref, { date: THU, start: 600 });
		toggleDone(data, ref);
		skipOccurrence(data, ref);
		expect(data.overrides).toEqual({ 'r:2026-10-27': { skipped: true } });
	});

	it('deleting a routine removes its overrides but nobody else’s', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [1] }), routine({ id: 'q', days: [1] })] });
		toggleDone(data, { kind: 'routine', routineId: 'r', date: TUE });
		toggleDone(data, { kind: 'routine', routineId: 'q', date: TUE });
		deleteRoutine(data, 'r');
		expect(data.routines.map((r) => r.id)).toEqual(['q']);
		expect(Object.keys(data.overrides)).toEqual(['q:2026-10-27']);
	});

	it('removing the last cycle day of a class deletes the class', () => {
		const data = makeData({ routines: [routine({ id: 'c', categoryId: CLASS_CATEGORY_ID, days: [1, 8] })] });
		removeCycleDay(data, 'c', 1);
		expect(data.routines[0]?.days).toEqual([8]);
		removeCycleDay(data, 'c', 8);
		expect(data.routines).toHaveLength(0);
	});
});

describe('split', () => {
	it('produces two pieces of at least 30m that add up to the original', () => {
		expect(splitLengths(50)).toBeNull();
		expect(splitLengths(60)).toEqual([30, 30]);
		expect(splitLengths(75)).toEqual([45, 30]);
		expect(splitLengths(70)).toEqual([30, 40]);
		expect(splitLengths(90)).toEqual([45, 45]);
		expect(splitLengths(180)).toEqual([90, 90]);
		for (let d = 60; d <= 600; d += 5) {
			const [a, b] = splitLengths(d) ?? [0, 0];
			expect(a + b).toBe(d);
			expect(Math.min(a, b)).toBeGreaterThanOrEqual(30);
		}
	});

	it('splits a one-time block in place: the second piece starts where the first ends', () => {
		const data = makeData({ blocks: [oneTime({ id: 'b', start: 540, duration: 120, allowSplit: true })] });
		expect(splitBlock(data, { kind: 'oneTime', id: 'b' }, () => 'b2')).toEqual(['b', 'b2']);
		expect(data.blocks.map((b) => [b.id, b.date, b.start, b.duration])).toEqual([
			['b', TUE, 540, 60],
			['b2', TUE, 600, 60],
		]);
	});

	it('splits a moved block at its current slot and keeps the original deadline anchor', () => {
		const data = makeData({
			blocks: [oneTime({ id: 'b', start: 540, duration: 90, allowSplit: true, moved: { date: THU, start: 600 } })],
		});
		splitBlock(data, { kind: 'oneTime', id: 'b' }, () => 'b2');
		expect(data.blocks[1]).toMatchObject({ id: 'b2', date: THU, start: 645, duration: 45, moved: null, anchor: TUE });
		expect(data.blocks[0]).toMatchObject({ duration: 45, moved: { date: THU, start: 600 } });
	});

	it('refuses when splitting is off, the block is done, or it is too short', () => {
		const data = makeData({
			blocks: [
				oneTime({ id: 'off', duration: 120, allowSplit: false }),
				oneTime({ id: 'done', duration: 120, allowSplit: true, done: true }),
				oneTime({ id: 'short', duration: 45, allowSplit: true }),
			],
		});
		for (const id of ['off', 'done', 'short']) {
			expect(splitBlock(data, { kind: 'oneTime', id }, () => 'x')).toBeNull();
		}
		expect(data.blocks).toHaveLength(3);
	});

	it('turns one routine instance into two one-time pieces and leaves other dates alone', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [1, 3], start: 540, duration: 90, allowSplit: true })] });
		let n = 0;
		splitBlock(data, { kind: 'routine', routineId: 'r', date: TUE }, () => `p${++n}`);
		expect(data.overrides).toEqual({ 'r:2026-10-27': { split: true } });
		expect(data.blocks.map((b) => [b.id, b.date, b.start, b.duration, b.routineId, b.anchor])).toEqual([
			['p1', TUE, 540, 45, 'r', TUE],
			['p2', TUE, 585, 45, 'r', TUE],
		]);
	});
});

describe('editor drafts', () => {
	it('starts new routines today, but leaves classes unbounded', () => {
		const data = makeData();
		createFromDraft(data, draft({ kind: 'routine', days: [3, 1, 1, 20] }), 'r', TUE);
		createFromDraft(data, draft({ kind: 'routine', categoryId: CLASS_CATEGORY_ID, days: [2] }), 'c', TUE);
		expect(data.routines[0]).toMatchObject({ id: 'r', days: [1, 3], from: TUE });
		expect(data.routines[1]?.from).toBeUndefined();
	});

	it('creates unplaced one-time blocks when no start is given', () => {
		const data = makeData();
		createFromDraft(data, draft({ start: null, finishBy: 'next' }), 'b', TUE);
		expect(data.blocks[0]).toMatchObject({ start: null, moved: null, finishBy: 'week' });
	});

	it('re-plans a one-time block when its slot is edited, and keeps the move otherwise', () => {
		const block = oneTime({ id: 'b', date: TUE, start: 540, moved: { date: THU, start: 600 } });
		applyDraftToBlock(block, draft({ title: 'Renamed', date: THU, start: 600 }));
		expect(block).toMatchObject({ title: 'Renamed', date: TUE, moved: { date: THU, start: 600 } });
		applyDraftToBlock(block, draft({ date: THU, start: 660 }));
		expect(block).toMatchObject({ date: THU, start: 660, moved: null });
	});

	it('keeps an empty title, so the block shows its category name', () => {
		const data = makeData();
		createFromDraft(data, draft({ title: '' }), 'b', TUE);
		expect(data.blocks[0]?.title).toBe('');
	});
});

describe('edit mode', () => {
	it('re-plans a dragged one-time block, leaving no move behind', () => {
		const data = makeData({
			blocks: [oneTime({ id: 'b', date: TUE, start: 540, moved: { date: TUE, start: 700 }, anchor: '2026-10-26' })],
		});
		replanBlock(data, 'b', { date: THU, start: 600 });
		expect(data.blocks[0]).toMatchObject({ date: THU, start: 600, moved: null });
		expect(data.blocks[0]?.anchor).toBeUndefined();

		const unplaced = makeData({ blocks: [oneTime({ id: 'u', start: null })] });
		replanBlock(unplaced, 'u', { date: THU, start: 480 });
		expect(unplaced.blocks[0]).toMatchObject({ date: THU, start: 480, moved: null });
	});

	it('re-plans a whole routine: new start, and the weekday swapped in both weeks', () => {
		// Mon + Wed in Week A, Mon in Week B; created on Thursday.
		const data = makeData({ routines: [routine({ id: 'r', days: [0, 2, 7], start: 540, from: THU })] });
		const ref = { kind: 'routine' as const, routineId: 'r', date: '2026-11-02' }; // a Week B Monday
		moveBlock(data, ref, { date: '2026-11-03', start: 600 });
		replanRoutine(data, 'r', '2026-11-02', { date: TUE, start: 600 }); // to a Tuesday
		expect(data.routines[0]).toMatchObject({ days: [1, 2, 8], start: 600, from: TUE });
		expect(data.overrides).toEqual({});
	});

	it('removes a weekday from a routine, and deletes it with the last one', () => {
		const data = makeData({ routines: [routine({ id: 'r', days: [0, 2, 7, 9] })] });
		data.overrides['r:2026-10-28'] = { done: true };
		removeWeekday(data, 'r', 2);
		expect(data.routines[0]?.days).toEqual([0, 7]);
		removeWeekday(data, 'r', 0);
		expect(data.routines).toEqual([]);
		expect(data.overrides).toEqual({});
	});

	it('resizes a one-time block, or every occurrence of a routine', () => {
		const data = makeData({ blocks: [oneTime({ id: 'b', duration: 60 })], routines: [routine({ id: 'r', days: [1, 2] })] });
		resizeBlock(data, { kind: 'oneTime', id: 'b' }, 105);
		resizeBlock(data, { kind: 'routine', routineId: 'r', date: TUE }, 45);
		expect(data.blocks[0]?.duration).toBe(105);
		expect(data.routines[0]?.duration).toBe(45);
	});
});
