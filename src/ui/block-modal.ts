/**
 * The block editor, used both for new blocks and for editing one-time blocks,
 * routines and classes. It edits a BlockDraft and hands it to the pure functions
 * in model/mutations.ts on save.
 */
import { Modal, setIcon, type App } from 'obsidian';
import { CLASS_CATEGORY_ID, LENGTH_PRESETS, MIN_PIECE_MINUTES, MINUTES_PER_DAY } from '../constants';
import {
	formatDuration,
	formatTime,
	isValidDate,
	parseDuration,
	parseTime,
	toDateStr,
	WEEKDAY_LETTERS,
	WEEKDAYS_SHORT,
	weekdayIndex,
} from '../model/dates';
import type { BlockDraft } from '../model/mutations';
import { displayTitle } from '../model/schedule';
import type { DateStr, FinishBy, OneTimeBlock, Routine } from '../model/types';
import type { SchedulerStore } from '../store';

export type EditorTarget =
	| { mode: 'new'; draft: BlockDraft; heading?: string }
	| { mode: 'edit-block'; block: OneTimeBlock }
	| { mode: 'edit-routine'; routine: Routine; date?: DateStr };

const FINISH_OPTIONS: { value: FinishBy; label: string }[] = [
	{ value: 'day', label: 'Same day' },
	{ value: 'week', label: 'End of week' },
	{ value: 'next', label: 'Before next occurrence' },
];

const MIN_LENGTH = 5;
export const DEFAULT_ROUTINE_START = 9 * 60;

/** Defaults for a new block planned on `date`. */
export function newDraft(store: SchedulerStore, date: DateStr): BlockDraft {
	const category = store.data.categories.find((c) => c.id !== CLASS_CATEGORY_ID) ?? store.data.categories[0];
	return {
		kind: 'oneTime',
		title: '',
		categoryId: category?.id ?? CLASS_CATEGORY_ID,
		duration: 60,
		date,
		start: null,
		days: [],
		finishBy: 'week',
		allowSplit: false,
	};
}

function draftFor(target: EditorTarget): BlockDraft {
	if (target.mode === 'new') return { ...target.draft, days: [...target.draft.days] };
	if (target.mode === 'edit-block') {
		const b = target.block;
		// Edit the block where it currently sits; changing that slot re-plans it.
		return {
			kind: 'oneTime',
			title: b.title,
			categoryId: b.categoryId,
			duration: b.duration,
			date: b.moved?.date ?? b.date,
			start: b.moved?.start ?? b.start,
			days: [],
			finishBy: b.finishBy,
			allowSplit: b.allowSplit,
		};
	}
	const r = target.routine;
	return {
		kind: 'routine',
		title: r.title,
		categoryId: r.categoryId,
		duration: r.duration,
		date: target.date ?? toDateStr(new Date()),
		start: r.start,
		days: [...r.days],
		finishBy: r.finishBy,
		allowSplit: r.allowSplit,
	};
}

export class BlockModal extends Modal {
	private readonly draft: BlockDraft;
	/** Whether the user picked "must finish by" themselves (so switching type keeps it). */
	private finishTouched: boolean;
	private titleInput!: HTMLInputElement;
	private customLength!: HTMLInputElement;
	private lengthButtons: { minutes: number; el: HTMLElement }[] = [];
	private typeEl!: HTMLElement;
	private whenEl!: HTMLElement;
	private rulesEl!: HTMLElement;
	private errorEl!: HTMLElement;

	constructor(
		app: App,
		private readonly store: SchedulerStore,
		private readonly target: EditorTarget,
		private readonly onDone?: () => void,
	) {
		super(app);
		this.draft = draftFor(target);
		this.finishTouched = target.mode !== 'new';
	}

	onOpen(): void {
		this.modalEl.addClass('bs-modal');
		this.setTitle(this.heading());
		const c = this.contentEl;

		// Optional: an untitled block shows its category name, which the placeholder previews.
		this.titleInput = c.createEl('input', {
			type: 'text',
			cls: 'bs-title-input',
			attr: { 'aria-label': 'Title (optional)' },
		});
		this.titleInput.value = this.draft.title;
		this.titleInput.addEventListener('input', () => {
			this.draft.title = this.titleInput.value;
		});
		this.titleInput.addEventListener('keydown', (evt) => {
			if (evt.key === 'Enter' && !evt.isComposing) {
				evt.preventDefault();
				this.save();
			}
		});

		this.renderCategories(this.field(c, 'Category'));
		this.renderLength(this.field(c, 'Length'));
		this.typeEl = this.field(c, 'Type');
		this.whenEl = c.createDiv('bs-when');
		this.rulesEl = c.createDiv('bs-rules');
		this.renderType();
		this.renderWhen();
		this.renderRules();
		this.renderFooter(c);
		this.applyColor();
		window.setTimeout(() => this.titleInput.focus(), 0);
	}

	onClose(): void {
		this.contentEl.empty();
		this.onDone?.();
	}

	private heading(): string {
		const t = this.target;
		if (t.mode === 'new') return t.heading ?? 'New block';
		if (t.mode === 'edit-block') return 'Edit block';
		return t.routine.categoryId === CLASS_CATEGORY_ID ? 'Edit class' : 'Edit routine';
	}

	private get isClass(): boolean {
		return this.draft.kind === 'routine' && this.draft.categoryId === CLASS_CATEGORY_ID;
	}

	/** A labelled row; returns the element to put its controls in. */
	private field(parent: HTMLElement, label: string): HTMLElement {
		const row = parent.createDiv('bs-field');
		row.createDiv({ cls: 'bs-field-label', text: label });
		return row.createDiv('bs-field-body');
	}

	/** The category drives swatch rings, the day toggles, and the title placeholder. */
	private applyColor(): void {
		this.contentEl.setCssProps({ '--bs-color': this.store.color(this.draft.categoryId) });
		const name = this.store.category(this.draft.categoryId)?.name;
		this.titleInput.placeholder = name ? `Title (optional, shows “${name}”)` : 'Title (optional)';
	}

	private renderCategories(body: HTMLElement): void {
		const grid = body.createDiv('bs-swatches');
		const buttons: HTMLElement[] = [];
		for (const category of this.store.data.categories) {
			const button = grid.createEl('button', { cls: 'bs-swatch' });
			button.setCssProps({ '--bs-color': category.color });
			button.createSpan('bs-swatch-dot');
			button.createSpan({ cls: 'bs-swatch-name', text: category.name });
			button.toggleClass('is-active', category.id === this.draft.categoryId);
			button.addEventListener('click', () => {
				this.draft.categoryId = category.id;
				for (const b of buttons) b.toggleClass('is-active', b === button);
				this.applyColor();
				this.renderRules();
			});
			buttons.push(button);
		}
	}

	private renderLength(body: HTMLElement): void {
		const row = body.createDiv('bs-options');
		this.lengthButtons = LENGTH_PRESETS.map((minutes) => {
			const el = row.createEl('button', { cls: 'bs-option', text: formatDuration(minutes) });
			el.addEventListener('click', () => {
				this.draft.duration = minutes;
				this.customLength.value = '';
				this.syncLength();
			});
			return { minutes, el };
		});
		this.customLength = row.createEl('input', {
			type: 'text',
			cls: 'bs-custom-length',
			attr: { placeholder: 'Custom', 'aria-label': 'Custom length, like 75m or 1h 15m' },
		});
		this.customLength.addEventListener('input', () => {
			const minutes = parseDuration(this.customLength.value);
			const valid = minutes !== null && minutes >= MIN_LENGTH && minutes <= MINUTES_PER_DAY;
			this.customLength.toggleClass('is-invalid', this.customLength.value.trim() !== '' && !valid);
			if (valid) {
				this.draft.duration = minutes;
				this.syncLength();
			}
		});
		this.customLength.addEventListener('blur', () => {
			this.customLength.removeClass('is-invalid');
			this.customLength.value = LENGTH_PRESETS.includes(this.draft.duration) ? '' : formatDuration(this.draft.duration);
			this.syncLength();
		});
		if (!LENGTH_PRESETS.includes(this.draft.duration)) this.customLength.value = formatDuration(this.draft.duration);
		this.syncLength();
	}

	private syncLength(): void {
		for (const b of this.lengthButtons) b.el.toggleClass('is-active', b.minutes === this.draft.duration);
		this.customLength.toggleClass('is-active', !LENGTH_PRESETS.includes(this.draft.duration));
	}

	private renderType(): void {
		const body = this.typeEl;
		body.empty();
		const segment = body.createDiv('bs-segment');
		const kinds: [BlockDraft['kind'], string][] = [
			['oneTime', 'One-time'],
			['routine', 'Routine'],
		];
		for (const [kind, label] of kinds) {
			const button = segment.createEl('button', { text: label });
			button.toggleClass('is-active', this.draft.kind === kind);
			// The type is fixed once a block exists.
			button.disabled = this.target.mode !== 'new' && this.draft.kind !== kind;
			button.addEventListener('click', () => this.setKind(kind));
		}
	}

	private setKind(kind: BlockDraft['kind']): void {
		if (this.draft.kind === kind) return;
		this.draft.kind = kind;
		if (kind === 'routine') {
			if (!this.draft.days.length) {
				const weekday = weekdayIndex(this.draft.date);
				this.draft.days = [weekday, weekday + 7];
			}
			this.draft.start ??= DEFAULT_ROUTINE_START;
			if (!this.finishTouched) this.draft.finishBy = 'next';
		} else if (this.draft.finishBy === 'next') {
			this.draft.finishBy = 'week';
		}
		this.renderType();
		this.renderWhen();
		this.renderRules();
	}

	private renderWhen(): void {
		const el = this.whenEl;
		el.empty();
		if (this.draft.kind === 'oneTime') {
			const row = el.createDiv('bs-field-row');
			const date = this.field(row, 'Date').createEl('input', { type: 'date' });
			date.value = this.draft.date;
			date.addEventListener('input', () => {
				if (isValidDate(date.value)) this.draft.date = date.value;
			});
			const startBody = this.field(row, 'Start');
			const time = startBody.createEl('input', { type: 'time' });
			time.value = this.draft.start === null ? '' : formatTime(this.draft.start);
			time.addEventListener('input', () => {
				this.draft.start = time.value ? parseTime(time.value) : null;
			});
			const clear = startBody.createEl('button', {
				cls: 'clickable-icon bs-clear',
				attr: { 'aria-label': 'Clear start time' },
			});
			setIcon(clear, 'x');
			clear.addEventListener('click', () => {
				time.value = '';
				this.draft.start = null;
			});
			el.createDiv({ cls: 'bs-hint', text: 'Leave the start empty to keep it in Unplaced and drag it in later.' });
			return;
		}

		const picker = this.field(el, 'Repeats on').createDiv('bs-cycle-picker');
		for (const week of [0, 1]) {
			const row = picker.createDiv('bs-cycle-row');
			const name = week === 0 ? 'A' : 'B';
			row.createSpan({ cls: 'bs-cycle-label', text: `Week ${name}` });
			for (let weekday = 0; weekday < 7; weekday++) {
				const index = week * 7 + weekday;
				const toggle = row.createEl('button', {
					cls: 'bs-day-toggle',
					text: WEEKDAY_LETTERS[weekday] ?? '',
					attr: { 'aria-label': `Week ${name} ${WEEKDAYS_SHORT[weekday] ?? ''}` },
				});
				toggle.toggleClass('is-on', this.draft.days.includes(index));
				toggle.addEventListener('click', () => {
					const on = !this.draft.days.includes(index);
					this.draft.days = on ? [...this.draft.days, index] : this.draft.days.filter((d) => d !== index);
					toggle.toggleClass('is-on', on);
				});
			}
		}
		const time = this.field(el, 'Default start').createEl('input', { type: 'time' });
		time.value = formatTime(this.draft.start ?? DEFAULT_ROUTINE_START);
		time.addEventListener('input', () => {
			const minutes = parseTime(time.value);
			if (minutes !== null) this.draft.start = minutes;
		});
	}

	private renderRules(): void {
		const el = this.rulesEl;
		el.empty();
		if (this.isClass) {
			el.createDiv({ cls: 'bs-hint', text: 'Classes are fixed. They can’t be dragged and are never marked missed.' });
			return;
		}
		const body = this.field(el, 'Must finish by');
		const segment = body.createDiv('bs-segment');
		const pieceOfRoutine = this.target.mode === 'edit-block' && this.target.block.routineId !== undefined;
		for (const option of FINISH_OPTIONS) {
			if (option.value === 'next' && this.draft.kind !== 'routine' && !pieceOfRoutine) continue;
			const button = segment.createEl('button', { text: option.label });
			button.toggleClass('is-active', this.draft.finishBy === option.value);
			button.addEventListener('click', () => {
				this.draft.finishBy = option.value;
				this.finishTouched = true;
				this.renderRules();
			});
		}
		body.createDiv({
			cls: 'bs-hint',
			text: 'If it’s missed and not rescheduled by then, it stays flagged as missed. Nothing is deleted.',
		});

		const label = el.createEl('label', { cls: 'bs-checkbox' });
		const checkbox = label.createEl('input', { type: 'checkbox' });
		checkbox.checked = this.draft.allowSplit;
		checkbox.addEventListener('change', () => {
			this.draft.allowSplit = checkbox.checked;
		});
		label.appendText(`Allow splitting into pieces of at least ${formatDuration(MIN_PIECE_MINUTES)}`);
	}

	private renderFooter(parent: HTMLElement): void {
		const footer = parent.createDiv('bs-modal-footer');
		if (this.target.mode !== 'new') {
			footer.createEl('button', { cls: 'mod-warning', text: 'Delete' }).addEventListener('click', () => this.delete());
		}
		this.errorEl = footer.createDiv('bs-error');
		footer.createEl('button', { text: 'Cancel' }).addEventListener('click', () => this.close());
		footer.createEl('button', { cls: 'mod-cta', text: 'Save' }).addEventListener('click', () => this.save());
	}

	private validate(): string | null {
		const d = this.draft;
		if (!this.store.category(d.categoryId)) return 'Pick a category.';
		if (!(d.duration >= MIN_LENGTH && d.duration <= MINUTES_PER_DAY)) return 'Length must be between 5m and 24h.';
		if (d.kind === 'oneTime' && !isValidDate(d.date)) return 'Pick a date.';
		if (d.kind === 'routine' && !d.days.length) return 'Pick at least one day.';
		if (d.kind === 'routine' && d.start === null) return 'Pick a start time.';
		if (d.start !== null && d.start + d.duration > MINUTES_PER_DAY) return 'It has to end by midnight.';
		return null;
	}

	private save(): void {
		const error = this.validate();
		if (error) {
			this.errorEl.setText(error);
			return;
		}
		const draft: BlockDraft = { ...this.draft, title: this.draft.title.trim(), days: [...this.draft.days] };
		const t = this.target;
		if (t.mode === 'new') void this.store.create(draft);
		else if (t.mode === 'edit-block') void this.store.editBlock(t.block.id, draft);
		else void this.store.editRoutine(t.routine.id, draft);
		this.close();
	}

	private delete(): void {
		const t = this.target;
		if (t.mode === 'edit-block') {
			void this.store.deleteBlock(t.block.id);
			this.close();
		} else if (t.mode === 'edit-routine') {
			const isClass = t.routine.categoryId === CLASS_CATEGORY_ID;
			new ConfirmModal(this.app, {
				title: isClass ? 'Delete class?' : 'Delete routine?',
				message: `“${displayTitle(this.store.data, t.routine.title, t.routine.categoryId)}” and all of its occurrences will be removed. This can't be undone.`,
				confirmText: 'Delete',
				onConfirm: () => {
					void this.store.deleteRoutine(t.routine.id);
					this.close();
				},
			}).open();
		}
	}
}

export interface ConfirmOptions {
	title: string;
	message: string;
	confirmText: string;
	onConfirm: () => void;
}

/** A small "are you sure?" dialog for destructive actions. */
export class ConfirmModal extends Modal {
	constructor(
		app: App,
		private readonly options: ConfirmOptions,
	) {
		super(app);
	}

	onOpen(): void {
		this.setTitle(this.options.title);
		this.contentEl.createEl('p', { text: this.options.message });
		const footer = this.contentEl.createDiv('bs-modal-footer');
		footer.createDiv('bs-error');
		footer.createEl('button', { text: 'Cancel' }).addEventListener('click', () => this.close());
		const confirm = footer.createEl('button', { cls: 'mod-warning', text: this.options.confirmText });
		confirm.addEventListener('click', () => {
			this.close();
			this.options.onConfirm();
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
