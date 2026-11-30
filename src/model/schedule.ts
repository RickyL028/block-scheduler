/**
 * The "minutes can't vanish" rule, kept in one pure function.
 *
 * resolveBlocks() turns the stored data into everything the timetable shows for a
 * date range. A block that isn't done is always visible somewhere: at its slot
 * (upcoming / in progress / missed) or in the strip above the grid. Moving a block
 * leaves a "moved" ghost at its original slot. Nothing is ever dropped automatically.
 */
import { CLASS_CATEGORY_ID } from '../constants';
import { instanceDates, nextOccurrence, occursOn, overrideKey, parseOverrideKey } from './cycle';
import { addDays, compareMoments, endOfWeek, minDate } from './dates';
import type {
	BlockRef,
	BlockState,
	DateStr,
	FinishBy,
	Minutes,
	Moment,
	OneTimeBlock,
	ResolvedBlock,
	Routine,
	SchedulerData,
	Slot,
} from './types';

export interface DateRange {
	start: DateStr;
	end: DateStr;
}

export interface Resolution {
	/** Blocks and ghosts drawn on dates inside the range, sorted by date and start. */
	grid: ResolvedBlock[];
	/** Unplaced blocks, plus missed blocks from earlier weeks that can still be rescheduled. */
	strip: ResolvedBlock[];
}

/**
 * How far before the range (or today) to look for missed routine instances that are
 * still inside their "must finish by" window. The longest window is "next occurrence",
 * which is at most 14 days after the original date.
 */
const CARRY_LOOKBACK_DAYS = 16;

/** One schedulable thing (a one-time block or a routine instance), normalised. */
interface Unit {
	key: string;
	ref: BlockRef;
	title: string;
	categoryId: string;
	duration: Minutes;
	finishBy: FinishBy;
	allowSplit: boolean;
	fixed: boolean;
	autoDone: boolean;
	done: boolean;
	/** Planned slot; null when unplaced. */
	planned: Slot | null;
	/** Where it is now; null when unplaced. */
	current: Slot | null;
	/** Planned date, known even when unplaced. */
	plannedDate: DateStr;
	/** Date the "must finish by" rule counts from. */
	anchor: DateStr;
	/** Routine used for "before next occurrence". */
	routine: Routine | undefined;
}

/** Identifies a block across renders, e.g. to animate the one that was just completed. */
export function blockKey(ref: BlockRef): string {
	return ref.kind === 'oneTime' ? `o:${ref.id}` : `r:${ref.routineId}:${ref.date}`;
}

/** What a block shows as its title: its own, or its category's name when it has none. */
export function displayTitle(data: SchedulerData, title: string, categoryId: string): string {
	return title.trim() || (data.categories.find((c) => c.id === categoryId)?.name ?? 'Untitled');
}

function isAutoDone(data: SchedulerData, categoryId: string): boolean {
	return data.categories.find((c) => c.id === categoryId)?.autoDone === true;
}

export function sameSlot(a: Slot, b: Slot): boolean {
	return a.date === b.date && a.start === b.start;
}

/**
 * Whether a moved block leaves a ghost at its original slot: always when it changed
 * day, and on the same day only if the old and new slots no longer overlap.
 */
export function showsGhost(planned: Slot, current: Slot, duration: Minutes): boolean {
	if (planned.date !== current.date) return true;
	return current.start >= planned.start + duration || current.start + duration <= planned.start;
}

/** The "must finish by" moment for a block planned on `anchor`. */
export function dueMoment(
	finishBy: FinishBy,
	anchor: DateStr,
	routine: Routine | undefined,
	weekAStart: DateStr,
): Moment {
	if (finishBy === 'day') return { date: anchor, minute: 1440 };
	if (finishBy === 'next' && routine) {
		const next = nextOccurrence(routine, anchor, weekAStart);
		if (next) return { date: next, minute: routine.start };
	}
	return { date: endOfWeek(anchor), minute: 1440 };
}

/**
 * State of a block sitting at `slot`. Classes and auto-done blocks are never missed:
 * once over, they count as done. Auto-done blocks can still be marked done early.
 */
export function placedState(
	unit: { duration: Minutes; done: boolean; fixed: boolean; autoDone: boolean },
	slot: Slot,
	now: Moment,
): Exclude<BlockState, 'moved'> {
	const started = compareMoments(now, { date: slot.date, minute: slot.start }) >= 0;
	const ended = compareMoments(now, { date: slot.date, minute: slot.start + unit.duration }) >= 0;
	if (unit.done && !unit.fixed) return 'done';
	if (ended) return unit.fixed || unit.autoDone ? 'done' : 'missed';
	return started ? 'in-progress' : 'upcoming';
}

function oneTimeUnit(data: SchedulerData, block: OneTimeBlock, routines: Map<string, Routine>): Unit {
	const planned = block.start === null ? null : { date: block.date, start: block.start };
	const ref: BlockRef = { kind: 'oneTime', id: block.id };
	return {
		key: blockKey(ref),
		ref,
		title: displayTitle(data, block.title, block.categoryId),
		categoryId: block.categoryId,
		duration: block.duration,
		finishBy: block.finishBy,
		allowSplit: block.allowSplit,
		fixed: false,
		autoDone: isAutoDone(data, block.categoryId),
		done: block.done,
		planned,
		current: block.moved ?? planned,
		plannedDate: block.date,
		anchor: block.anchor ?? block.date,
		routine: block.routineId ? routines.get(block.routineId) : undefined,
	};
}

function instanceUnit(data: SchedulerData, routine: Routine, date: DateStr): Unit | null {
	const override = data.overrides[overrideKey(routine.id, date)];
	if (override?.skipped || override?.split) return null;
	const planned = { date, start: routine.start };
	const ref: BlockRef = { kind: 'routine', routineId: routine.id, date };
	const fixed = routine.categoryId === CLASS_CATEGORY_ID;
	return {
		key: blockKey(ref),
		ref,
		title: displayTitle(data, routine.title, routine.categoryId),
		categoryId: routine.categoryId,
		duration: routine.duration,
		finishBy: routine.finishBy,
		allowSplit: routine.allowSplit,
		fixed,
		autoDone: fixed || isAutoDone(data, routine.categoryId),
		done: override?.done === true,
		planned,
		current: override?.moved ?? planned,
		plannedDate: date,
		anchor: date,
		routine,
	};
}

/**
 * Every one-time block, every routine instance whose original date is in [from, to],
 * and every instance moved into `range` from outside that window.
 */
function collectUnits(data: SchedulerData, from: DateStr, to: DateStr, range: DateRange): Unit[] {
	const weekAStart = data.settings.weekAStart;
	const routines = new Map(data.routines.map((r) => [r.id, r]));
	const units = new Map<string, Unit>();
	const add = (u: Unit | null) => {
		if (u) units.set(u.key, u);
	};

	for (const block of data.blocks) add(oneTimeUnit(data, block, routines));
	for (const routine of data.routines) {
		for (const date of instanceDates(routine, from, to, weekAStart)) add(instanceUnit(data, routine, date));
	}
	for (const [key, override] of Object.entries(data.overrides)) {
		const moved = override.moved;
		if (!moved || moved.date < range.start || moved.date > range.end) continue;
		const parsed = parseOverrideKey(key);
		const routine = parsed && routines.get(parsed.routineId);
		// An override only counts while the routine still has an instance on that date.
		if (parsed && routine && occursOn(routine, parsed.date, weekAStart)) {
			add(instanceUnit(data, routine, parsed.date));
		}
	}
	return [...units.values()];
}

function toResolved(
	unit: Unit,
	state: BlockState,
	at: { date: DateStr; start: Minutes | null },
	due: Moment,
	now: Moment,
	carried = false,
): ResolvedBlock {
	const moved = unit.planned && unit.current && !sameSlot(unit.planned, unit.current);
	return {
		key: state === 'moved' ? `${unit.key}#ghost` : unit.key,
		ref: unit.ref,
		title: unit.title,
		categoryId: unit.categoryId,
		duration: unit.duration,
		state,
		date: at.date,
		start: at.start,
		movedFrom: moved ? unit.planned : null,
		movedTo: moved ? unit.current : null,
		due,
		pastDue: state === 'missed' && compareMoments(now, due) >= 0,
		fixed: unit.fixed,
		autoDone: unit.autoDone,
		allowSplit: unit.allowSplit,
		finishBy: unit.finishBy,
		carried,
	};
}

function byTime(a: ResolvedBlock, b: ResolvedBlock): number {
	if (a.date !== b.date) return a.date < b.date ? -1 : 1;
	const diff = (a.start ?? -1) - (b.start ?? -1);
	return diff || a.title.localeCompare(b.title) || a.key.localeCompare(b.key);
}

/**
 * Resolves every block that touches `range` (inclusive dates) at time `now`.
 *
 * - grid: each block whose current slot is in the range, with state upcoming /
 *   in-progress / done / missed, plus a "moved" ghost at the original slot of each
 *   block that was dragged away from it.
 * - strip: unplaced one-time blocks planned in the range. When the range reaches today
 *   or later, it also holds earlier unplaced blocks that aren't done, and earlier
 *   missed blocks that are still before their "must finish by" (carried = true).
 *   Missed blocks past their deadline stay flagged at their own slot. They are never deleted.
 */
export function resolveBlocks(data: SchedulerData, range: DateRange, now: Moment): Resolution {
	const inRange = (date: DateStr) => date >= range.start && date <= range.end;
	const showCarried = range.end >= now.date;
	const from = addDays(minDate(range.start, now.date), -CARRY_LOOKBACK_DAYS);
	const grid: ResolvedBlock[] = [];
	const strip: ResolvedBlock[] = [];

	for (const unit of collectUnits(data, from, range.end, range)) {
		const due = dueMoment(unit.finishBy, unit.anchor, unit.routine, data.settings.weekAStart);

		if (!unit.current) {
			// An unplaced block has no time to be over, so an auto-done one counts as done once its day has passed.
			const past = unit.plannedDate < now.date;
			const done = unit.done || (unit.autoDone && past);
			const state = done ? 'done' : past ? 'missed' : 'upcoming';
			const overdue = !done && unit.plannedDate < range.start && showCarried;
			if (inRange(unit.plannedDate) || overdue) {
				strip.push(toResolved(unit, state, { date: unit.plannedDate, start: null }, due, now));
			}
			continue;
		}

		const current = unit.current;
		const state = placedState(unit, current, now);
		if (inRange(current.date)) {
			grid.push(toResolved(unit, state, current, due, now));
		} else if (
			showCarried &&
			current.date < range.start &&
			state === 'missed' &&
			compareMoments(now, due) < 0
		) {
			strip.push(toResolved(unit, state, current, due, now, true));
		}

		const planned = unit.planned;
		if (planned && inRange(planned.date) && !sameSlot(planned, current) && showsGhost(planned, current, unit.duration)) {
			grid.push(toResolved(unit, 'moved', planned, due, now));
		}
	}

	return { grid: grid.sort(byTime), strip: strip.sort(byTime) };
}
