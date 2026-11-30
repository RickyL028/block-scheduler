/**
 * Pure edits on SchedulerData. Each function mutates `data` in place; the store wraps
 * them with saving and change notifications. Routine instance changes only ever touch
 * that instance's override, so other dates of the same routine are unaffected.
 */
import { CLASS_CATEGORY_ID, MIN_PIECE_MINUTES, SNAP_MINUTES } from '../constants';
import { occursOn, overrideKey, parseOverrideKey } from './cycle';
import { minDate, weekdayIndex } from './dates';
import type {
	BlockRef,
	DateStr,
	FinishBy,
	InstanceOverride,
	Minutes,
	OneTimeBlock,
	Routine,
	SchedulerData,
	Slot,
} from './types';

/** What the block editor produces, for both new and existing blocks. */
export interface BlockDraft {
	kind: 'oneTime' | 'routine';
	title: string;
	categoryId: string;
	duration: Minutes;
	/** One-time: the planned date. Routine: the date it was created from. */
	date: DateStr;
	/** One-time: optional (null = unplaced). Routine: the default start, required. */
	start: Minutes | null;
	/** Routine only: cycle days 0–13. */
	days: number[];
	finishBy: FinishBy;
	allowSplit: boolean;
}

export function findBlock(data: SchedulerData, id: string): OneTimeBlock | undefined {
	return data.blocks.find((b) => b.id === id);
}

export function findRoutine(data: SchedulerData, id: string): Routine | undefined {
	return data.routines.find((r) => r.id === id);
}

/** Applies `edit` to one instance's override, dropping the override once it is empty. */
function editOverride(data: SchedulerData, routineId: string, date: DateStr, edit: (o: InstanceOverride) => void): void {
	const key = overrideKey(routineId, date);
	const o: InstanceOverride = { ...data.overrides[key] };
	edit(o);
	if (!o.moved) delete o.moved;
	if (!o.done) delete o.done;
	if (!o.skipped) delete o.skipped;
	if (!o.split) delete o.split;
	if (Object.keys(o).length) data.overrides[key] = o;
	else delete data.overrides[key];
}

/**
 * Moves a block to `to`. Dropping an unplaced block onto the grid plans it there.
 * Moving a placed block records the new slot and keeps the original (for the ghost).
 * Moving it back to its original slot clears the move.
 */
export function moveBlock(data: SchedulerData, ref: BlockRef, to: Slot): void {
	const target = { date: to.date, start: to.start };
	if (ref.kind === 'oneTime') {
		const block = findBlock(data, ref.id);
		if (!block) return;
		if (block.start === null) {
			block.date = target.date;
			block.start = target.start;
			block.moved = null;
		} else {
			const isPlanned = block.date === target.date && block.start === target.start;
			block.moved = isPlanned ? null : target;
		}
		return;
	}
	const routine = findRoutine(data, ref.routineId);
	if (!routine) return;
	const isPlanned = ref.date === target.date && routine.start === target.start;
	editOverride(data, routine.id, ref.date, (o) => {
		o.moved = isPlanned ? undefined : target;
	});
}

/**
 * Makes `to` a one-time block's new plan, the way the editor does, so no ghost is left
 * behind. Dragging in edit mode uses this instead of moveBlock.
 */
export function replanBlock(data: SchedulerData, id: string, to: Slot): void {
	const block = findBlock(data, id);
	if (!block) return;
	block.date = to.date;
	block.start = to.start;
	block.moved = null;
	delete block.anchor;
}

/**
 * Edit mode: moves a routine itself rather than one occurrence. It starts at `to.start`
 * from now on, and dragging the occurrence planned on `date` to another weekday swaps
 * that weekday for the new one in both weeks of the cycle. Any move recorded for that
 * occurrence is dropped, so no ghost is left.
 */
export function replanRoutine(data: SchedulerData, routineId: string, date: DateStr, to: Slot): void {
	const routine = findRoutine(data, routineId);
	if (!routine) return;
	const from = weekdayIndex(date);
	const target = weekdayIndex(to.date);
	if (from !== target) routine.days = cleanDays(routine.days.map((d) => (d % 7 === from ? d - from + target : d)));
	routine.start = to.start;
	// Keep it visible where it was dropped, even if that's before the day it was created.
	if (routine.from && to.date < routine.from) routine.from = to.date;
	editOverride(data, routineId, date, (o) => {
		o.moved = undefined;
	});
}

/** Edit mode: stops a routine on one weekday (0 = Mon) in both weeks; deletes it once no days remain. */
export function removeWeekday(data: SchedulerData, routineId: string, weekday: number): void {
	const routine = findRoutine(data, routineId);
	if (!routine) return;
	routine.days = routine.days.filter((d) => d % 7 !== weekday);
	if (!routine.days.length) deleteRoutine(data, routineId);
}

/**
 * Changes a block's length. On a routine instance this changes the routine, so every
 * occurrence gets the new length (as editing the routine would).
 */
export function resizeBlock(data: SchedulerData, ref: BlockRef, duration: Minutes): void {
	if (ref.kind === 'oneTime') {
		const block = findBlock(data, ref.id);
		if (block) block.duration = duration;
		return;
	}
	const routine = findRoutine(data, ref.routineId);
	if (routine) routine.duration = duration;
}

/** Puts a moved block back at its original slot. */
export function resetMove(data: SchedulerData, ref: BlockRef): void {
	if (ref.kind === 'oneTime') {
		const block = findBlock(data, ref.id);
		if (block) block.moved = null;
		return;
	}
	editOverride(data, ref.routineId, ref.date, (o) => {
		o.moved = undefined;
	});
}

export function isDone(data: SchedulerData, ref: BlockRef): boolean {
	if (ref.kind === 'oneTime') return findBlock(data, ref.id)?.done === true;
	return data.overrides[overrideKey(ref.routineId, ref.date)]?.done === true;
}

export function setDone(data: SchedulerData, ref: BlockRef, done: boolean): void {
	if (ref.kind === 'oneTime') {
		const block = findBlock(data, ref.id);
		if (block) block.done = done;
		return;
	}
	editOverride(data, ref.routineId, ref.date, (o) => {
		o.done = done;
	});
}

export function toggleDone(data: SchedulerData, ref: BlockRef): void {
	setDone(data, ref, !isDone(data, ref));
}

/** "Delete this occurrence" for a routine instance. Other dates are unaffected. */
export function skipOccurrence(data: SchedulerData, ref: BlockRef): void {
	if (ref.kind !== 'routine') return;
	editOverride(data, ref.routineId, ref.date, (o) => {
		o.skipped = true;
		o.moved = undefined;
		o.done = undefined;
	});
}

export function deleteOneTime(data: SchedulerData, id: string): void {
	data.blocks = data.blocks.filter((b) => b.id !== id);
}

/** Deletes a routine and all of its per-instance overrides. */
export function deleteRoutine(data: SchedulerData, routineId: string): void {
	data.routines = data.routines.filter((r) => r.id !== routineId);
	for (const key of Object.keys(data.overrides)) {
		if (parseOverrideKey(key)?.routineId === routineId) delete data.overrides[key];
	}
}

/** Removes one cycle day from a class (or any routine); deletes it once no days remain. */
export function removeCycleDay(data: SchedulerData, routineId: string, day: number): void {
	const routine = findRoutine(data, routineId);
	if (!routine) return;
	routine.days = routine.days.filter((d) => d !== day);
	if (!routine.days.length) deleteRoutine(data, routineId);
}

/** Lengths of the two pieces "Split" makes, or null if a piece would be under the minimum. */
export function splitLengths(duration: Minutes): [Minutes, Minutes] | null {
	if (duration < MIN_PIECE_MINUTES * 2) return null;
	const half = Math.round(duration / 2 / SNAP_MINUTES) * SNAP_MINUTES;
	const first = Math.min(Math.max(half, MIN_PIECE_MINUTES), duration - MIN_PIECE_MINUTES);
	return [first, duration - first];
}

/**
 * Splits a block into two pieces whose lengths add up to the original. The second
 * piece starts where the first ends. A split routine instance becomes two one-time
 * pieces (the instance is marked split), so other dates of the routine are untouched.
 * Returns the ids of the two pieces, or null if the block can't be split.
 */
export function splitBlock(data: SchedulerData, ref: BlockRef, newId: () => string): [string, string] | null {
	if (ref.kind === 'oneTime') {
		const index = data.blocks.findIndex((b) => b.id === ref.id);
		const block = data.blocks[index];
		const lengths = block && !block.done && block.allowSplit ? splitLengths(block.duration) : null;
		if (!block || !lengths) return null;
		const [first, second] = lengths;
		const current = block.moved ?? (block.start === null ? null : { date: block.date, start: block.start });
		const piece: OneTimeBlock = {
			...block,
			id: newId(),
			duration: second,
			date: current?.date ?? block.date,
			start: current ? current.start + first : null,
			moved: null,
			anchor: block.anchor ?? block.date,
		};
		block.duration = first;
		data.blocks.splice(index + 1, 0, piece);
		return [block.id, piece.id];
	}

	const routine = findRoutine(data, ref.routineId);
	const override = data.overrides[overrideKey(ref.routineId, ref.date)];
	if (!routine || routine.categoryId === CLASS_CATEGORY_ID || !routine.allowSplit) return null;
	if (override?.done || override?.skipped || override?.split) return null;
	if (!occursOn(routine, ref.date, data.settings.weekAStart)) return null;
	const lengths = splitLengths(routine.duration);
	if (!lengths) return null;
	const [first, second] = lengths;
	const current = override?.moved ?? { date: ref.date, start: routine.start };
	const base = {
		title: routine.title,
		categoryId: routine.categoryId,
		finishBy: routine.finishBy,
		allowSplit: routine.allowSplit,
		done: false,
		anchor: ref.date,
		routineId: routine.id,
	};
	const a: OneTimeBlock = {
		...base,
		id: newId(),
		duration: first,
		date: ref.date,
		start: routine.start,
		moved: override?.moved ? { ...current } : null,
	};
	const b: OneTimeBlock = {
		...base,
		id: newId(),
		duration: second,
		date: current.date,
		start: current.start + first,
		moved: null,
	};
	data.blocks.push(a, b);
	editOverride(data, routine.id, ref.date, (o) => {
		o.split = true;
		o.moved = undefined;
	});
	return [a.id, b.id];
}

function cleanDays(days: number[]): number[] {
	return [...new Set(days)].filter((d) => d >= 0 && d < 14).sort((a, b) => a - b);
}

/** Adds a new one-time block or routine from the editor. */
export function createFromDraft(data: SchedulerData, draft: BlockDraft, id: string, today: DateStr): void {
	if (draft.kind === 'oneTime') {
		data.blocks.push({
			id,
			title: draft.title,
			categoryId: draft.categoryId,
			duration: draft.duration,
			date: draft.date,
			start: draft.start,
			moved: null,
			done: false,
			finishBy: draft.finishBy === 'next' ? 'week' : draft.finishBy,
			allowSplit: draft.allowSplit,
		});
		return;
	}
	const routine: Routine = {
		id,
		title: draft.title,
		categoryId: draft.categoryId,
		duration: draft.duration,
		start: draft.start ?? 9 * 60,
		days: cleanDays(draft.days),
		finishBy: draft.finishBy,
		allowSplit: draft.allowSplit,
	};
	// Classes have no start date. Other routines begin on the day they're created, so a new
	// routine doesn't fill past weeks with missed blocks.
	if (draft.categoryId !== CLASS_CATEGORY_ID) routine.from = minDate(today, draft.date);
	data.routines.push(routine);
}

/**
 * Applies editor changes to a one-time block. Changing its date or start time in the
 * editor re-plans it (no ghost). Dragging it is what counts as a move.
 */
export function applyDraftToBlock(block: OneTimeBlock, draft: BlockDraft): void {
	const shownDate = block.moved?.date ?? block.date;
	const shownStart = block.moved?.start ?? block.start;
	if (shownDate !== draft.date || shownStart !== draft.start) {
		block.date = draft.date;
		block.start = draft.start;
		block.moved = null;
		delete block.anchor;
	}
	block.title = draft.title;
	block.categoryId = draft.categoryId;
	block.duration = draft.duration;
	block.finishBy = draft.finishBy;
	block.allowSplit = draft.allowSplit;
}

/** Applies editor changes to a routine (all of its instances). */
export function applyDraftToRoutine(routine: Routine, draft: BlockDraft): void {
	routine.title = draft.title;
	routine.categoryId = draft.categoryId;
	routine.duration = draft.duration;
	routine.start = draft.start ?? routine.start;
	routine.days = cleanDays(draft.days);
	routine.finishBy = draft.finishBy;
	routine.allowSplit = draft.allowSplit;
}
