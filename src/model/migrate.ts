/**
 * Schema versioning for data.json. migrate() accepts whatever loadData() returned
 * (nothing, an older version, or hand-edited JSON) and returns a complete, current
 * SchedulerData.
 */
import { CLASS_CATEGORY_ID, DEFAULT_CATEGORIES, DEFAULT_SETTINGS, SCHEMA_VERSION } from '../constants';
import { addDays, isValidDate, startOfWeek } from './dates';
import type { Category, SchedulerData, Settings } from './types';

export function defaultData(today: string): SchedulerData {
	return {
		version: SCHEMA_VERSION,
		settings: { ...DEFAULT_SETTINGS, weekAStart: startOfWeek(today) },
		categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
		routines: [],
		blocks: [],
		overrides: {},
		// Start recording with today; earlier days predate the stats.
		statsThrough: addDays(today, -1),
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function intIn(value: unknown, min: number, max: number, fallback: number): number {
	return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

function migrateSettings(raw: unknown, fallback: Settings): Settings {
	const s = isRecord(raw) ? raw : {};
	const dayStartHour = intIn(s.dayStartHour, 0, 23, fallback.dayStartHour);
	let dayEndHour = intIn(s.dayEndHour, 1, 24, fallback.dayEndHour);
	if (dayEndHour <= dayStartHour) dayEndHour = Math.min(24, dayStartHour + 1);
	const weekAStart =
		typeof s.weekAStart === 'string' && isValidDate(s.weekAStart) ? s.weekAStart : fallback.weekAStart;
	return { weekAStart, dayStartHour, dayEndHour };
}

/** Whether a category is auto-done when data.json doesn't say (v1 data, hand-edited JSON). */
function defaultAutoDone(id: string): boolean {
	return DEFAULT_CATEGORIES.find((c) => c.id === id)?.autoDone ?? false;
}

function migrateCategories(raw: unknown): Category[] {
	const list = Array.isArray(raw)
		? raw
				.filter(
					(c): c is Record<string, unknown> & Omit<Category, 'autoDone'> =>
						isRecord(c) && typeof c.id === 'string' && typeof c.name === 'string' && typeof c.color === 'string',
				)
				.map((c) => ({
					id: c.id,
					name: c.name,
					color: c.color,
					autoDone: typeof c.autoDone === 'boolean' ? c.autoDone : defaultAutoDone(c.id),
				}))
		: [];
	const categories = list.length ? list : DEFAULT_CATEGORIES.map((c) => ({ ...c }));
	// The class category is built in; restore it if it went missing.
	if (!categories.some((c) => c.id === CLASS_CATEGORY_ID)) {
		const builtIn = DEFAULT_CATEGORIES.find((c) => c.id === CLASS_CATEGORY_ID);
		if (builtIn) categories.push({ ...builtIn });
	}
	return categories;
}

export function migrate(raw: unknown, today: string): SchedulerData {
	const base = defaultData(today);
	if (!isRecord(raw)) return base;

	// Steps, oldest first:
	// v2 added Category.autoDone. migrateCategories() fills it in by category id (Light,
	// Class and Recovery are auto-done), so it needs no separate step here.
	// v3 added statsThrough. Without it, stats start with today (the default).

	return {
		version: SCHEMA_VERSION,
		settings: migrateSettings(raw.settings, base.settings),
		categories: migrateCategories(raw.categories),
		routines: Array.isArray(raw.routines) ? (raw.routines as SchedulerData['routines']) : [],
		blocks: Array.isArray(raw.blocks) ? (raw.blocks as SchedulerData['blocks']) : [],
		overrides: isRecord(raw.overrides) ? (raw.overrides as SchedulerData['overrides']) : {},
		statsThrough:
			typeof raw.statsThrough === 'string' && isValidDate(raw.statsThrough) ? raw.statsThrough : base.statsThrough,
	};
}
