/**
 * Data model for Block Scheduler.
 *
 * Everything persisted is plain JSON stored in data.json via Plugin.loadData/saveData.
 * When the persisted shape changes, bump SCHEMA_VERSION in constants.ts and add a
 * migration step in migrate.ts.
 */

/** A local calendar date, "YYYY-MM-DD". */
export type DateStr = string;

/** Minutes since local midnight (0–1440). */
export type Minutes = number;

/**
 * "Must finish by" rule, counted from the block's original (planned) date:
 * - day:  end of that day
 * - week: end of that Mon–Sun week
 * - next: start of the routine's next occurrence (routines only; otherwise behaves like "week")
 */
export type FinishBy = 'day' | 'week' | 'next';

/** A position on the timetable. */
export interface Slot {
	date: DateStr;
	start: Minutes;
}

/** A point in local time. `minute` may be 1440, meaning the very end of `date`. */
export interface Moment {
	date: DateStr;
	minute: Minutes;
}

export interface Category {
	id: string;
	name: string;
	/** Hex colour, "#rrggbb". */
	color: string;
	/** Blocks here are never missed: once their time is over they count as done. */
	autoDone: boolean;
}

/** A block that repeats on chosen days of the 14-day A/B cycle. */
export interface Routine {
	id: string;
	/** Empty means untitled: the block shows its category name. */
	title: string;
	categoryId: string;
	duration: Minutes;
	/** Default start time for every generated instance. */
	start: Minutes;
	/** Cycle days: 0–6 = Week A Mon–Sun, 7–13 = Week B Mon–Sun. */
	days: number[];
	finishBy: FinishBy;
	allowSplit: boolean;
	/** First date that generates instances. Unset = unbounded (used for classes). */
	from?: DateStr;
}

/** A block that happens once. */
export interface OneTimeBlock {
	id: string;
	/** Empty means untitled: the block shows its category name. */
	title: string;
	categoryId: string;
	duration: Minutes;
	/** Planned day. */
	date: DateStr;
	/** Planned start; null means unplaced (it lives in the strip above the grid). */
	start: Minutes | null;
	/** Where it was dragged to, while it no longer sits at its planned slot. */
	moved: Slot | null;
	done: boolean;
	finishBy: FinishBy;
	allowSplit: boolean;
	/** Date the "must finish by" rule counts from, when it differs from `date` (split pieces). */
	anchor?: DateStr;
	/** Routine this block was split off from, used to find its "next occurrence". */
	routineId?: string;
}

/** Changes to a single routine instance. Stored under overrideKey(routineId, date). */
export interface InstanceOverride {
	moved?: Slot;
	done?: boolean;
	/** "Delete this occurrence". */
	skipped?: boolean;
	/** Replaced by one-time pieces, whose `routineId`/`anchor` point back here. */
	split?: boolean;
}

export interface Settings {
	/** The Monday that starts a Week A. */
	weekAStart: DateStr;
	/** First hour shown in the grid (0–23). */
	dayStartHour: number;
	/** Hour the grid ends at (1–24). */
	dayEndHour: number;
}

export interface SchedulerData {
	version: number;
	settings: Settings;
	categories: Category[];
	routines: Routine[];
	blocks: OneTimeBlock[];
	/** Keyed by `${routineId}:${YYYY-MM-DD}` (the instance's original date). */
	overrides: Record<string, InstanceOverride>;
	/** Last day whose outcome has been written to stats.jsonl (see model/stats.ts). */
	statsThrough: DateStr;
}

/** Identifies where a rendered block came from, so UI actions know what to change. */
export type BlockRef =
	| { kind: 'oneTime'; id: string }
	| { kind: 'routine'; routineId: string; date: DateStr };

/**
 * State of one rendered entry. "moved" is only used for the ghost left at a moved
 * block's original slot; the block itself keeps one of the other four states.
 */
export type BlockState = 'upcoming' | 'in-progress' | 'done' | 'missed' | 'moved';

/** One thing to draw: a block, a ghost (state "moved"), or an unplaced chip (start null). */
export interface ResolvedBlock {
	/** Unique per entry; ghosts get a "#ghost" suffix. */
	key: string;
	ref: BlockRef;
	/** The block's own title, or its category name when it has none. */
	title: string;
	categoryId: string;
	duration: Minutes;
	state: BlockState;
	/** Where this entry is drawn. For ghosts this is the original slot. */
	date: DateStr;
	/** null for unplaced chips. */
	start: Minutes | null;
	/** Original slot, set whenever the block sits somewhere other than planned. */
	movedFrom: Slot | null;
	/** Current slot, set whenever the block sits somewhere other than planned. */
	movedTo: Slot | null;
	/** The "must finish by" moment. */
	due: Moment;
	/** Missed and past its "must finish by". It stays flagged; nothing is deleted. */
	pastDue: boolean;
	/** Classes: not draggable, never missed. */
	fixed: boolean;
	/** Never missed: counts as done once over (classes, and categories set to auto-done). */
	autoDone: boolean;
	allowSplit: boolean;
	finishBy: FinishBy;
	/** Strip only: missed in an earlier week but still before its "must finish by". */
	carried: boolean;
}
