import type { Category, Settings } from './model/types';

/** Bump when the persisted shape changes, and add a step in model/migrate.ts. */
export const SCHEMA_VERSION = 3;

export const VIEW_TYPE_BLOCK_SCHEDULER = 'block-scheduler-view';
export const PLUGIN_ICON = 'calendar-clock';

/** Grid metrics. */
export const HOUR_HEIGHT = 64;
export const SNAP_MINUTES = 15;
export const MINUTES_PER_DAY = 1440;

/** Smallest piece "Split" may produce. */
export const MIN_PIECE_MINUTES = 30;

/** Length chips in the block editor. */
export const LENGTH_PRESETS = [30, 45, 60, 90, 120, 180];

/** Length of a block dropped from the edit-mode palette. */
export const PALETTE_BLOCK_MINUTES = 60;

/** The built-in category whose routines are treated as fixed classes. */
export const CLASS_CATEGORY_ID = 'class';

export const DEFAULT_CATEGORIES: Category[] = [
	{ id: 'deep', name: 'Deep', color: '#ff7a66', autoDone: false },
	{ id: 'focused', name: 'Focused', color: '#f6b23e', autoDone: false },
	{ id: 'steady', name: 'Steady', color: '#5cc8b4', autoDone: false },
	{ id: 'light', name: 'Light', color: '#b3bccb', autoDone: true },
	{ id: CLASS_CATEGORY_ID, name: 'Class', color: '#86a6ff', autoDone: true },
	{ id: 'recovery', name: 'Recovery', color: '#a3d977', autoDone: true },
];

/** Used when a block points at a category that no longer exists. */
export const FALLBACK_COLOR = '#9aa0a6';

export const DEFAULT_SETTINGS: Omit<Settings, 'weekAStart'> = {
	dayStartHour: 7,
	dayEndHour: 23,
};
