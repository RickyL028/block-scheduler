/**
 * Statistics records. Nothing in the plugin reads or shows them: they are appended to
 * stats.jsonl (one JSON object per line) so the history is there if it's ever needed.
 *
 * - An "event" is written for each change you make to a block, as it happens.
 * - A "day" is written once a day has ended, with how each of its blocks turned out.
 *
 * Times use the same local dates and minutes as data.json. See README.md for the format.
 */
import { CLASS_CATEGORY_ID } from '../constants';
import { overrideKey, weekLabel } from './cycle';
import { addDays, dateRange, nowMoment } from './dates';
import { findBlock, findRoutine, isDone } from './mutations';
import { displayTitle, resolveBlocks } from './schedule';
import type { BlockRef, BlockState, DateStr, Minutes, Moment, ResolvedBlock, SchedulerData, Slot } from './types';

/** The most days written in one go, e.g. after the plugin hasn't run for a long time. */
const MAX_CATCH_UP_DAYS = 400;

export type StatsAction =
	| 'create'
	| 'edit'
	| 'done'
	| 'undone'
	| 'move'
	| 'move-back'
	| 'replan'
	| 'resize'
	| 'split'
	| 'skip'
	| 'delete'
	| 'remove-weekday';

/** A block (or a whole routine) as it stood when the record was written. */
export interface StatsBlock {
	/** One-time block id, or routine id. */
	id: string;
	kind: 'one-time' | 'routine' | 'class';
	/** Routine occurrences only: the occurrence's original date. */
	date?: DateStr;
	/** Its title, or its category name when it has none. */
	title: string;
	categoryId: string;
	duration: Minutes;
	/** Where it sits; null when unplaced, or for a whole routine. */
	slot: Slot | null;
}

export interface StatsEvent {
	type: 'event';
	/** When it happened, ISO 8601 in UTC. */
	at: string;
	/** The same moment as a local date and minute. */
	local: Moment;
	action: StatsAction;
	/** The block before the change ("create" and "edit": after it). */
	block: StatsBlock;
	/** move / replan: where it was dropped. */
	to?: Slot;
	/** resize: the new length. */
	length?: Minutes;
	/** remove-weekday: 0 = Mon … 6 = Sun. */
	weekday?: number;
}

export interface DayBlock extends StatsBlock {
	/** done, missed, or "moved" when it was dragged to another slot (then see movedTo). */
	state: BlockState;
	/** Its planned slot, when it sat somewhere else. */
	movedFrom?: Slot;
	/** Where it went, for a "moved" entry. */
	movedTo?: Slot;
	/** Marked done by you; false when it only counts as done because it is auto-done. */
	markedDone: boolean;
	autoDone: boolean;
}

export interface DayRecord {
	type: 'day';
	date: DateStr;
	week: 'A' | 'B';
	/** When it was written: the first time the plugin ran after the day ended. */
	recordedAt: string;
	blocks: DayBlock[];
}

export type StatsRecord = StatsEvent | DayRecord;

/** A one-time block or routine occurrence, described for an event. Null if it doesn't exist. */
export function statsBlock(data: SchedulerData, ref: BlockRef): StatsBlock | null {
	if (ref.kind === 'oneTime') {
		const b = findBlock(data, ref.id);
		if (!b) return null;
		const planned = b.start === null ? null : { date: b.date, start: b.start };
		return {
			id: b.id,
			kind: 'one-time',
			title: displayTitle(data, b.title, b.categoryId),
			categoryId: b.categoryId,
			duration: b.duration,
			slot: b.moved ?? planned,
		};
	}
	const r = findRoutine(data, ref.routineId);
	const whole = routineBlock(data, ref.routineId);
	if (!r || !whole) return null;
	return {
		...whole,
		date: ref.date,
		slot: data.overrides[overrideKey(r.id, ref.date)]?.moved ?? { date: ref.date, start: r.start },
	};
}

/** A whole routine, described for an event. Null if it doesn't exist. */
export function routineBlock(data: SchedulerData, routineId: string): StatsBlock | null {
	const r = findRoutine(data, routineId);
	if (!r) return null;
	return {
		id: r.id,
		kind: r.categoryId === CLASS_CATEGORY_ID ? 'class' : 'routine',
		title: displayTitle(data, r.title, r.categoryId),
		categoryId: r.categoryId,
		duration: r.duration,
		slot: null,
	};
}

export function statsEvent(
	action: StatsAction,
	block: StatsBlock,
	when: Date,
	extra: Pick<StatsEvent, 'to' | 'length' | 'weekday'> = {},
): StatsEvent {
	return { type: 'event', at: when.toISOString(), local: nowMoment(when), action, block, ...extra };
}

function dayBlock(data: SchedulerData, entry: ResolvedBlock): DayBlock {
	const ref = entry.ref;
	const block: DayBlock = {
		id: ref.kind === 'oneTime' ? ref.id : ref.routineId,
		kind: ref.kind === 'oneTime' ? 'one-time' : entry.fixed ? 'class' : 'routine',
		title: entry.title,
		categoryId: entry.categoryId,
		duration: entry.duration,
		slot: entry.start === null ? null : { date: entry.date, start: entry.start },
		state: entry.state,
		markedDone: isDone(data, ref),
		autoDone: entry.autoDone,
	};
	if (ref.kind === 'routine') block.date = ref.date;
	if (entry.state === 'moved' && entry.movedTo) block.movedTo = entry.movedTo;
	else if (entry.movedFrom) block.movedFrom = entry.movedFrom;
	return block;
}

/**
 * How `date` turned out, as of `now`: every block that sat on it (with its final state),
 * a "moved" entry for each block planned on it but dragged elsewhere, and its unplaced blocks.
 */
export function dayRecord(data: SchedulerData, date: DateStr, now: Moment, recordedAt: string): DayRecord {
	const { grid, strip } = resolveBlocks(data, { start: date, end: date }, now);
	return {
		type: 'day',
		date,
		week: weekLabel(date, data.settings.weekAStart),
		recordedAt,
		blocks: [...grid, ...strip].map((e) => dayBlock(data, e)),
	};
}

/** Days that have ended since `through` and still need a day record, oldest first. */
export function daysToRecord(through: DateStr, today: DateStr): DateStr[] {
	const last = addDays(today, -1);
	const earliest = addDays(today, -MAX_CATCH_UP_DAYS);
	const next = addDays(through, 1);
	const first = next > earliest ? next : earliest;
	return first > last ? [] : dateRange(first, last);
}
