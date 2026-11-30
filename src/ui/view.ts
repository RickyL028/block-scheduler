/**
 * The timetable view: one Mon–Sun week of time blocks.
 *
 * Rendering is a pure function of the store's data and the current minute: each
 * render resolves the week with resolveBlocks() and rebuilds the grid. Renders are
 * held back while a drag is in progress and applied when it ends.
 *
 * Edit mode adds a palette of categories to drag onto the grid as weekly routines,
 * resize handles on blocks, and makes dragging re-plan a block (or a whole routine)
 * instead of moving one occurrence.
 */
import { ItemView, Menu, Notice, setIcon, setTooltip, type WorkspaceLeaf } from 'obsidian';
import {
	CLASS_CATEGORY_ID,
	HOUR_HEIGHT,
	PALETTE_BLOCK_MINUTES,
	PLUGIN_ICON,
	VIEW_TYPE_BLOCK_SCHEDULER,
} from '../constants';
import { weekLabel } from '../model/cycle';
import {
	addDays,
	compareMoments,
	dateRange,
	dayOfMonth,
	formatDateShort,
	formatDayAndNumber,
	formatDuration,
	formatTime,
	formatWeekRange,
	nowMoment,
	startOfWeek,
	toDateStr,
	weekdayIndex,
	WEEKDAYS_SHORT,
} from '../model/dates';
import { assignLanes, type LanePosition } from '../model/layout';
import { findBlock, findRoutine, isDone, splitLengths, type BlockDraft } from '../model/mutations';
import { blockKey, resolveBlocks } from '../model/schedule';
import type { DateStr, Minutes, Moment, ResolvedBlock, Slot } from '../model/types';
import { uid, type SchedulerStore } from '../store';
import { BlockModal, ConfirmModal, DEFAULT_ROUTINE_START, newDraft } from './block-modal';
import { DragController, type DayColumn, type DragHost, type DragItem } from './drag';

const px = (n: number) => `${n}px`;

/** Pieces of confetti thrown when a block is completed. */
const CONFETTI_PIECES = 14;
/** Longest completion animation, after which its leftovers are removed. */
const CELEBRATION_MS = 1000;

/** One-off animations to play on the next render, keyed by blockKey(). */
type BlockAnimation = 'complete' | 'appear';

/** "Sun, Nov 1" for end-of-day deadlines, otherwise "Thu, Oct 29, 09:00". */
export function formatDue(due: Moment): string {
	return due.minute >= 1440 ? formatDateShort(due.date) : `${formatDateShort(due.date)}, ${formatTime(due.minute)}`;
}

export class BlockSchedulerView extends ItemView implements DragHost {
	columns: DayColumn[] = [];
	visible = { start: 7 * 60, end: 23 * 60 };
	scrollEl!: HTMLElement;

	private weekStart: DateStr = startOfWeek(toDateStr(new Date()));
	private editing = false;
	private titleEl!: HTMLElement;
	private tagEl!: HTMLElement;
	private editButton!: HTMLButtonElement;
	private paletteEl!: HTMLElement;
	private stripEl!: HTMLElement;
	private gridEl: HTMLElement | null = null;
	private readonly drag = new DragController(this);
	private readonly animations = new Map<string, BlockAnimation>();
	private renderHeld = false;
	private renderedMinute = '';
	private scrollPending = true;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly store: SchedulerStore,
	) {
		super(leaf);
	}

	getViewType(): string {
		return VIEW_TYPE_BLOCK_SCHEDULER;
	}

	getDisplayText(): string {
		return 'Block Scheduler';
	}

	getIcon(): string {
		return PLUGIN_ICON;
	}

	async onOpen(): Promise<void> {
		const root = this.contentEl;
		root.empty();
		root.addClass('bs-view');
		this.buildHeader(root.createDiv('bs-header'));
		this.paletteEl = root.createDiv('bs-strip bs-palette');
		this.stripEl = root.createDiv('bs-strip');
		this.scrollEl = root.createDiv('bs-scroll');
		this.gridEl = this.scrollEl.createDiv('bs-grid');

		this.register(this.store.onChange(() => this.render()));
		// Checked often, but only re-rendered when the minute changes (now-line, states).
		this.registerInterval(window.setInterval(() => this.tick(), 15_000));
		this.render();
	}

	async onClose(): Promise<void> {
		this.drag.cancel();
	}

	// ---- Navigation (also used by commands) ----

	shiftWeek(weeks: number): void {
		this.weekStart = addDays(this.weekStart, weeks * 7);
		this.render();
	}

	goToToday(): void {
		this.weekStart = startOfWeek(toDateStr(new Date()));
		this.scrollPending = true;
		this.render();
	}

	/** Edit mode: drag categories in from the palette, stretch blocks, double-click to edit. */
	toggleEditMode(on = !this.editing): void {
		this.editing = on;
		this.contentEl.toggleClass('is-editing', on);
		this.editButton.toggleClass('is-active', on);
		this.editButton.setAttr('aria-pressed', String(on));
		this.editButton.empty();
		setIcon(this.editButton.createSpan('bs-button-icon'), on ? 'check' : 'pencil');
		this.editButton.createSpan({ text: on ? 'Done editing' : 'Edit' });
		this.render();
	}

	/** Opens the editor for a new block, on today if it's in view, else on the week's Monday. */
	openNewBlock(preset: Partial<BlockDraft> = {}): void {
		const draft = { ...newDraft(this.store, this.defaultDate()), ...preset };
		new BlockModal(this.app, this.store, { mode: 'new', draft }).open();
	}

	private defaultDate(): DateStr {
		const today = toDateStr(new Date());
		return today >= this.weekStart && today <= addDays(this.weekStart, 6) ? today : this.weekStart;
	}

	/** What edit mode adds: a routine on `date`'s weekday in both Week A and Week B, starting at `start`. */
	private weeklyDraft(date: DateStr, start: Minutes, preset: Partial<BlockDraft> = {}): BlockDraft {
		const weekday = weekdayIndex(date);
		return {
			...newDraft(this.store, date),
			kind: 'routine',
			start,
			days: [weekday, weekday + 7],
			finishBy: 'next',
			...preset,
		};
	}

	// ---- DragHost ----

	colorFor(item: { categoryId: string }): string {
		return this.store.color(item.categoryId);
	}

	onDoubleClick(entry: ResolvedBlock): void {
		if (this.editing) this.openEditor(entry);
		else this.toggleDone(entry);
	}

	onDrop(entry: ResolvedBlock, slot: Slot): void {
		if (entry.date === slot.date && entry.start === slot.start) return;
		// In edit mode a drop changes the plan itself, as the editor does, so no ghost is left.
		const ref = entry.ref;
		if (this.editing) {
			if (ref.kind === 'oneTime') {
				void this.store.replan(ref.id, slot);
				return;
			}
			const routine = findRoutine(this.store.data, ref.routineId);
			const otherDays = routine?.days.some((d) => d % 7 !== weekdayIndex(ref.date));
			if (routine && otherDays && routine.start !== slot.start) {
				new Notice(`Every “${entry.title}” now starts at ${formatTime(slot.start)}.`);
			}
			void this.store.replanRoutine(ref.routineId, ref.date, slot);
			return;
		}
		void this.store.move(entry.ref, slot);
		// Moving is always allowed. Just point it out when the new slot runs past "must finish by".
		const end: Moment = { date: slot.date, minute: slot.start + entry.duration };
		if (entry.start !== null && compareMoments(end, entry.due) > 0) {
			new Notice(`"${entry.title}" now ends after its finish-by (${formatDue(entry.due)}).`);
		}
	}

	onAdd(item: DragItem, slot: Slot | null): void {
		const preset = { categoryId: item.categoryId, duration: item.duration };
		// A press without dragging (or a tap on touch) opens the editor with that category instead.
		if (!slot) {
			this.openNewBlock(this.weeklyDraft(this.defaultDate(), DEFAULT_ROUTINE_START, preset));
			return;
		}
		const id = uid();
		this.animations.set(blockKey({ kind: 'routine', routineId: id, date: slot.date }), 'appear');
		void this.store.create(this.weeklyDraft(slot.date, slot.start, preset), id);
	}

	onStretch(entry: ResolvedBlock, duration: Minutes): void {
		const ref = entry.ref;
		void this.store.resize(ref, duration);
		if (ref.kind !== 'routine') return;
		// A weekly routine changing every week is expected; say so only when other weekdays change too.
		const otherDays = findRoutine(this.store.data, ref.routineId)?.days.some((d) => d % 7 !== weekdayIndex(ref.date));
		if (otherDays) new Notice(`Every “${entry.title}” is now ${formatDuration(duration)}.`);
	}

	onCreate(date: DateStr, start: Minutes, duration: Minutes): void {
		this.openNewBlock(this.editing ? this.weeklyDraft(date, start, { duration }) : { date, start, duration });
	}

	onGestureEnd(): void {
		if (this.renderHeld) this.render();
	}

	// ---- Rendering ----

	render(): void {
		if (!this.gridEl) return;
		if (this.drag.active) {
			this.renderHeld = true;
			return;
		}
		this.renderHeld = false;
		const now = nowMoment();
		this.renderedMinute = `${now.date} ${now.minute}`;
		const range = { start: this.weekStart, end: addDays(this.weekStart, 6) };
		const { grid, strip } = resolveBlocks(this.store.data, range, now);

		this.titleEl.setText(formatWeekRange(this.weekStart));
		this.tagEl.setText(`Week ${weekLabel(this.weekStart, this.store.data.settings.weekAStart)}`);
		this.renderPalette();
		this.renderStrip(strip);
		this.renderGrid(this.gridEl, grid, now);
		this.animations.clear();
		if (this.scrollPending) {
			this.scrollPending = false;
			this.scrollToFocus(grid, now);
		}
	}

	private tick(): void {
		const now = nowMoment();
		if (`${now.date} ${now.minute}` !== this.renderedMinute) this.render();
	}

	private buildHeader(header: HTMLElement): void {
		const left = header.createDiv('bs-header-left');
		const nav = left.createDiv('bs-nav');
		this.iconButton(nav, 'chevron-left', 'Previous week', () => this.shiftWeek(-1));
		this.iconButton(nav, 'chevron-right', 'Next week', () => this.shiftWeek(1));
		this.titleEl = left.createDiv('bs-title');
		setTooltip(this.titleEl, 'Go to today');
		this.titleEl.addEventListener('click', () => this.goToToday());
		this.tagEl = left.createSpan('bs-week-tag');

		const right = header.createDiv('bs-header-right');
		this.editButton = right.createEl('button', { cls: 'bs-edit-toggle', attr: { 'aria-pressed': 'false' } });
		setIcon(this.editButton.createSpan('bs-button-icon'), 'pencil');
		this.editButton.createSpan({ text: 'Edit' });
		this.editButton.addEventListener('click', () => this.toggleEditMode());
		const newButton = right.createEl('button', { cls: 'mod-cta', text: 'New block' });
		newButton.addEventListener('click', () => this.openNewBlock());
	}

	private iconButton(parent: HTMLElement, icon: string, label: string, onClick: () => void): void {
		const button = parent.createEl('button', { cls: 'clickable-icon bs-icon-button', attr: { 'aria-label': label } });
		setIcon(button, icon);
		button.addEventListener('click', onClick);
	}

	/** Edit mode only: every category as a chip to drag onto the grid. */
	private renderPalette(): void {
		const palette = this.paletteEl;
		palette.empty();
		palette.toggle(this.editing);
		if (!this.editing) return;
		palette.createSpan({ cls: 'bs-strip-label', text: 'Drag to add' });
		const list = palette.createDiv('bs-strip-items');
		for (const category of this.store.data.categories) {
			const chip = list.createDiv('bs-palette-chip');
			chip.setCssProps({ '--bs-color': category.color });
			chip.toggleClass('is-class', category.id === CLASS_CATEGORY_ID);
			chip.createSpan('bs-palette-dot');
			chip.createSpan({ text: category.name });
			const item: DragItem = { title: category.name, categoryId: category.id, duration: PALETTE_BLOCK_MINUTES };
			chip.addEventListener('pointerdown', (evt) => this.drag.beginAdd(evt, item, chip));
		}
		palette.createSpan({
			cls: 'bs-palette-hint',
			text: 'New blocks repeat weekly. Stretch a block’s bottom edge to resize it, double-click to edit.',
		});
	}

	private renderStrip(entries: ResolvedBlock[]): void {
		const strip = this.stripEl;
		strip.empty();
		strip.toggle(entries.length > 0);
		if (!entries.length) return;
		strip.createSpan({ cls: 'bs-strip-label', text: 'Unplaced' });
		const list = strip.createDiv('bs-strip-items');
		for (const entry of entries) {
			const chip = list.createDiv({ cls: ['bs-chip', `is-${entry.state}`] });
			chip.setCssProps({ '--bs-color': this.colorFor(entry) });
			chip.toggleClass('is-class', entry.categoryId === CLASS_CATEGORY_ID);
			if (this.animations.get(entry.key) === 'complete') chip.addClass('is-celebrating');
			if (entry.state === 'done') setIcon(chip.createSpan('bs-check'), 'check');
			chip.createSpan({ cls: 'bs-chip-title', text: entry.title });
			// Carried (missed) chips still have a slot, so show its time too.
			const when = entry.start === null ? '' : ` ${formatTime(entry.start)}`;
			chip.createSpan({
				cls: 'bs-chip-meta',
				text: `${formatDayAndNumber(entry.date)}${when} · ${formatDuration(entry.duration)}`,
			});
			setTooltip(chip, this.describe(entry));
			chip.addEventListener('pointerdown', (evt) => this.drag.beginChip(evt, entry, chip));
			chip.addEventListener('contextmenu', (evt) => this.openMenu(evt, entry));
		}
	}

	private renderGrid(gridEl: HTMLElement, entries: ResolvedBlock[], now: Moment): void {
		const { dayStartHour, dayEndHour } = this.store.data.settings;
		// Widen the hours if anything sits outside them, so no block is ever hidden.
		let startHour = dayStartHour;
		let endHour = dayEndHour;
		for (const e of entries) {
			if (e.start === null) continue;
			startHour = Math.min(startHour, Math.floor(e.start / 60));
			endHour = Math.max(endHour, Math.ceil((e.start + e.duration) / 60));
		}
		endHour = Math.min(24, Math.max(endHour, startHour + 1));
		this.visible = { start: startHour * 60, end: endHour * 60 };

		gridEl.empty();
		gridEl.setCssProps({
			'--bs-hour-height': px(HOUR_HEIGHT),
			'--bs-grid-height': px((endHour - startHour) * HOUR_HEIGHT),
		});

		const dates = dateRange(this.weekStart, addDays(this.weekStart, 6));
		gridEl.createDiv('bs-corner');
		dates.forEach((date, i) => {
			const head = gridEl.createDiv('bs-day-head');
			head.toggleClass('is-today', date === now.date);
			head.createSpan({ cls: 'bs-day-name', text: WEEKDAYS_SHORT[i] ?? '' });
			head.createSpan({ cls: 'bs-day-num', text: String(dayOfMonth(date)) });
		});

		const times = gridEl.createDiv('bs-times');
		for (let h = startHour; h < endHour; h++) {
			times.createDiv({ cls: 'bs-time', text: formatTime(h * 60) }).setCssProps({ top: px(this.y(h * 60)) });
		}

		this.columns = dates.map((date) => {
			const el = gridEl.createDiv('bs-day');
			el.toggleClass('is-today', date === now.date);
			el.addEventListener('pointerdown', (evt) => {
				if (evt.target === el) this.drag.beginCreate(evt, date, el);
			});
			return { date, el };
		});

		for (const col of this.columns) {
			const dayEntries = entries.filter((e) => e.date === col.date && e.start !== null);
			const lanes = assignLanes(
				dayEntries.map((e) => ({ key: e.key, start: e.start ?? 0, end: (e.start ?? 0) + e.duration })),
			);
			for (const e of dayEntries) this.renderEntry(col.el, e, lanes.get(e.key) ?? { lane: 0, lanes: 1 });
			if (col.date === now.date && now.minute >= this.visible.start && now.minute <= this.visible.end) {
				col.el.createDiv('bs-now').setCssProps({ top: px(this.y(now.minute)) });
			}
		}
	}

	private renderEntry(colEl: HTMLElement, entry: ResolvedBlock, pos: LanePosition): void {
		const start = entry.start ?? 0;
		const height = Math.max((entry.duration / 60) * HOUR_HEIGHT - 2, 12);
		const isGhost = entry.state === 'moved';
		const el = colEl.createDiv({ cls: isGhost ? 'bs-ghost' : ['bs-block', `is-${entry.state}`] });
		el.toggleClass('is-class', entry.categoryId === CLASS_CATEGORY_ID);
		el.setCssProps({
			'--bs-color': this.colorFor(entry),
			top: px(this.y(start)),
			height: px(height),
			left: `calc(4px + (100% - 8px) * ${pos.lane / pos.lanes})`,
			width: `calc((100% - 8px) / ${pos.lanes} - ${pos.lanes > 1 ? 2 : 0}px)`,
		});
		el.toggleClass('is-compact', height < 30);
		setTooltip(el, this.describe(entry));
		el.addEventListener('contextmenu', (evt) => this.openMenu(evt, entry));

		if (isGhost) {
			el.createSpan({ cls: 'bs-ghost-label', text: `${entry.title} → ${this.movedLabel(entry)}` });
			return;
		}
		el.toggleClass('is-fixed', entry.fixed);
		const title = el.createDiv('bs-block-title');
		if (entry.state === 'done') setIcon(title.createSpan('bs-check'), 'check');
		if (entry.state === 'missed') setIcon(title.createSpan('bs-alert'), 'alert-circle');
		title.createSpan({ cls: 'bs-block-name', text: entry.title });
		if (height >= 34) {
			el.createDiv({ cls: 'bs-block-time', text: `${formatTime(start)}–${formatTime(start + entry.duration)}` });
		}
		// Classes are fixed, except in edit mode.
		el.addEventListener('pointerdown', (evt) => this.drag.beginBlock(evt, entry, el, this.editing || !entry.fixed));
		if (this.editing) this.addEditControls(el, entry);

		const animation = this.animations.get(entry.key);
		if (animation === 'appear') el.addClass('is-appearing');
		else if (animation === 'complete') this.celebrate(colEl, el);
	}

	/**
	 * Edit mode: a handle to stretch the block, and a quick delete. On a routine the
	 * delete removes that weekday, and the routine itself once it has no days left.
	 */
	private addEditControls(el: HTMLElement, entry: ResolvedBlock): void {
		const handle = el.createDiv('bs-resize');
		setTooltip(handle, entry.ref.kind === 'routine' ? 'Drag to change the length of every occurrence' : 'Drag to change the length');
		handle.addEventListener('pointerdown', (evt) => {
			evt.stopPropagation();
			this.drag.beginResize(evt, entry, el);
		});
		const ref = entry.ref;
		const remove = el.createDiv('bs-block-delete');
		setIcon(remove, 'x');
		if (ref.kind === 'oneTime') {
			setTooltip(remove, 'Delete block');
		} else {
			const weekday = weekdayIndex(ref.date);
			const lastDay = findRoutine(this.store.data, ref.routineId)?.days.every((d) => d % 7 === weekday) ?? true;
			const kind = entry.fixed ? 'class' : 'routine';
			setTooltip(remove, lastDay ? `Delete ${kind}` : `Remove ${kind} from ${WEEKDAYS_SHORT[weekday] ?? 'this day'}`);
		}
		remove.addEventListener('pointerdown', (evt) => evt.stopPropagation());
		remove.addEventListener('click', (evt) => {
			evt.stopPropagation();
			if (ref.kind === 'oneTime') void this.store.deleteBlock(ref.id);
			else void this.store.removeWeekday(ref.routineId, weekdayIndex(ref.date));
		});
	}

	/** Marks a block done or undone, and celebrates when it gets done. */
	private toggleDone(entry: ResolvedBlock): void {
		if (entry.fixed || entry.state === 'moved') return;
		const done = isDone(this.store.data, entry.ref);
		// An auto-done block that's over is done whatever its flag says, so there's nothing to undo.
		if (entry.state === 'done' && !done) return;
		if (!done) this.animations.set(entry.key, 'complete');
		void this.store.toggleDone(entry.ref);
	}

	/** The completion animation: the block pops and turns grey, and confetti bursts out of it. */
	private celebrate(colEl: HTMLElement, el: HTMLElement): void {
		el.addClass('is-celebrating');
		const burst = colEl.createDiv('bs-burst');
		burst.setCssProps({
			'--bs-color': el.style.getPropertyValue('--bs-color'),
			left: px(el.offsetLeft + el.offsetWidth / 2),
			top: px(el.offsetTop + el.offsetHeight / 2),
		});
		for (let i = 0; i < CONFETTI_PIECES; i++) {
			const angle = ((i + Math.random() * 0.6) / CONFETTI_PIECES) * 2 * Math.PI;
			const distance = 28 + Math.random() * 30;
			burst.createSpan('bs-confetti').setCssProps({
				'--dx': px(Math.cos(angle) * distance),
				'--dy': px(Math.sin(angle) * distance - 10),
				'--spin': `${Math.round(Math.random() * 540 - 270)}deg`,
				'--delay': `${Math.round(Math.random() * 80)}ms`,
			});
		}
		window.setTimeout(() => {
			burst.remove();
			el.removeClass('is-celebrating');
		}, CELEBRATION_MS);
	}

	/** Pixel offset of `minute` from the top of the grid. */
	private y(minute: Minutes): number {
		return ((minute - this.visible.start) / 60) * HOUR_HEIGHT;
	}

	/** Where a ghost's block went: "Thu", "Mon, Nov 2" (another week) or "15:30" (same day). */
	private movedLabel(ghost: ResolvedBlock): string {
		const to = ghost.movedTo;
		if (!to) return '';
		if (to.date === ghost.date) return formatTime(to.start);
		if (startOfWeek(to.date) === startOfWeek(ghost.date)) return WEEKDAYS_SHORT[weekdayIndex(to.date)] ?? '';
		return formatDateShort(to.date);
	}

	/** Hover text for a block, ghost or chip. */
	private describe(entry: ResolvedBlock): string {
		const when =
			entry.start === null
				? `${formatDateShort(entry.date)}, not placed yet`
				: `${formatDateShort(entry.date)}, ${formatTime(entry.start)}–${formatTime(entry.start + entry.duration)}`;
		const lines = [entry.title, `${when} · ${formatDuration(entry.duration)}`];
		if (entry.state === 'moved') {
			if (entry.movedTo) lines.push(`Moved to ${formatDateShort(entry.movedTo.date)}, ${formatTime(entry.movedTo.start)}`);
			return lines.join('\n');
		}
		if (entry.movedFrom) {
			lines.push(`Moved from ${formatDateShort(entry.movedFrom.date)}, ${formatTime(entry.movedFrom.start)}`);
		}
		if (entry.fixed) return lines.join('\n');
		const due = formatDue(entry.due);
		if (entry.state === 'missed') lines.push(entry.pastDue ? `Missed, was due by ${due}` : `Missed, reschedule by ${due}`);
		else if (entry.state === 'done') lines.push('Done');
		else if (entry.autoDone) lines.push('Done automatically once it’s over');
		else lines.push(`Finish by ${due}`);
		return lines.join('\n');
	}

	private scrollToFocus(entries: ResolvedBlock[], now: Moment): void {
		const inWeek = now.date >= this.weekStart && now.date <= addDays(this.weekStart, 6);
		const starts = entries.map((e) => e.start).filter((s): s is number => s !== null);
		const focus = inWeek ? now.minute - 90 : (starts.length ? Math.min(...starts) : this.visible.start) - 30;
		// Wait a frame: the view may still be opening and have no height yet.
		window.requestAnimationFrame(() => {
			this.scrollEl.scrollTop = Math.max(0, this.y(focus));
		});
	}

	// ---- Context menu ----

	private openMenu(evt: MouseEvent, entry: ResolvedBlock): void {
		evt.preventDefault();
		evt.stopPropagation();
		const menu = new Menu();
		const ref = entry.ref;

		if (entry.state === 'moved') {
			menu.addItem((item) =>
				item
					.setTitle('Move back here')
					.setIcon('undo-2')
					.onClick(() => void this.store.resetMove(ref)),
			);
			menu.showAtMouseEvent(evt);
			return;
		}

		const done = entry.state === 'done';
		const editLabel = ref.kind === 'oneTime' ? 'Edit' : entry.fixed ? 'Edit class' : 'Edit routine';
		menu.addItem((item) =>
			item
				.setTitle(editLabel)
				.setIcon('pencil')
				.onClick(() => this.openEditor(entry)),
		);
		// Auto-done blocks that are over stay done, so they have nothing to toggle.
		if (!entry.fixed && !(done && !isDone(this.store.data, ref))) {
			menu.addItem((item) =>
				item
					.setTitle(done ? 'Mark undone' : 'Mark done')
					.setIcon(done ? 'rotate-ccw' : 'check')
					.onClick(() => this.toggleDone(entry)),
			);
		}
		const pieces = !entry.fixed && !done && entry.allowSplit ? splitLengths(entry.duration) : null;
		if (pieces) {
			menu.addItem((item) =>
				item
					.setTitle(`Split (${formatDuration(pieces[0])} + ${formatDuration(pieces[1])})`)
					.setIcon('scissors')
					.onClick(() => void this.store.split(ref)),
			);
		}
		if (entry.movedFrom) {
			menu.addItem((item) =>
				item
					.setTitle('Move back to original slot')
					.setIcon('undo-2')
					.onClick(() => void this.store.resetMove(ref)),
			);
		}

		menu.addSeparator();
		if (ref.kind === 'oneTime') {
			menu.addItem((item) =>
				item
					.setTitle('Delete')
					.setIcon('trash-2')
					.setWarning(true)
					.onClick(() => void this.store.deleteBlock(ref.id)),
			);
		} else {
			menu.addItem((item) =>
				item
					.setTitle('Delete this occurrence')
					.setIcon('calendar-x')
					.setWarning(true)
					.onClick(() => void this.store.skipOccurrence(ref)),
			);
			menu.addItem((item) =>
				item
					.setTitle(entry.fixed ? 'Delete class' : 'Delete routine')
					.setIcon('trash-2')
					.setWarning(true)
					.onClick(() => this.confirmDeleteRoutine(ref.routineId, entry.title, entry.fixed)),
			);
		}
		menu.showAtMouseEvent(evt);
	}

	private openEditor(entry: ResolvedBlock): void {
		const ref = entry.ref;
		if (ref.kind === 'oneTime') {
			const block = findBlock(this.store.data, ref.id);
			if (block) new BlockModal(this.app, this.store, { mode: 'edit-block', block }).open();
			return;
		}
		const routine = findRoutine(this.store.data, ref.routineId);
		if (routine) new BlockModal(this.app, this.store, { mode: 'edit-routine', routine, date: ref.date }).open();
	}

	private confirmDeleteRoutine(routineId: string, title: string, isClass: boolean): void {
		new ConfirmModal(this.app, {
			title: isClass ? 'Delete class?' : 'Delete routine?',
			message: `“${title}” and all of its occurrences will be removed. This can't be undone.`,
			confirmText: 'Delete',
			onConfirm: () => void this.store.deleteRoutine(routineId),
		}).open();
	}
}
