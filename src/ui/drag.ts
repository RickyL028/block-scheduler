/**
 * Pointer gestures on the timetable:
 * - drag a block to move it (snaps to 15 minutes)
 * - drag a chip from the unplaced strip onto the grid
 * - drag a category from the edit-mode palette onto the grid to add a block
 * - drag a block's bottom edge (edit mode) to change its length
 * - drag on empty space to sketch a new block
 * - two presses without movement on the same block are a double-click
 * Esc cancels a gesture in progress. Touch input only gets taps, so scrolling still works.
 */
import { HOUR_HEIGHT, MINUTES_PER_DAY, SNAP_MINUTES } from '../constants';
import { formatDuration, formatTime } from '../model/dates';
import type { DateStr, Minutes, ResolvedBlock, Slot } from '../model/types';

export interface DayColumn {
	date: DateStr;
	el: HTMLElement;
}

/** What a drag preview needs. A ResolvedBlock is one; palette categories make their own. */
export interface DragItem {
	title: string;
	categoryId: string;
	duration: Minutes;
}

/** What the controller needs from the view. */
export interface DragHost {
	/** Day columns currently on screen, Monday first. */
	readonly columns: DayColumn[];
	/** Minutes shown in the grid, [start, end). */
	readonly visible: { start: Minutes; end: Minutes };
	readonly scrollEl: HTMLElement;
	/** Gets the is-dragging class while a drag is in progress. */
	readonly contentEl: HTMLElement;
	colorFor(item: { categoryId: string }): string;
	onDoubleClick(entry: ResolvedBlock): void;
	onDrop(entry: ResolvedBlock, slot: Slot): void;
	/** A palette category was dropped on `slot`, or pressed without dragging (slot null). */
	onAdd(item: DragItem, slot: Slot | null): void;
	onStretch(entry: ResolvedBlock, duration: Minutes): void;
	onCreate(date: DateStr, start: Minutes, duration: Minutes): void;
	/** Called after every gesture, so the view can apply renders it held back. */
	onGestureEnd(): void;
}

type Gesture =
	| { kind: 'move' | 'place'; entry: ResolvedBlock; sourceEl: HTMLElement; grab: Minutes }
	| { kind: 'add'; item: DragItem; sourceEl: HTMLElement; grab: Minutes }
	| { kind: 'resize'; entry: ResolvedBlock; sourceEl: HTMLElement; colEl: HTMLElement }
	| { kind: 'create'; date: DateStr; colEl: HTMLElement; anchor: Minutes };

const DRAG_THRESHOLD_PX = 4;
const EDGE_ZONE_PX = 36;
const EDGE_SCROLL_STEP_PX = 12;
const DOUBLE_CLICK_MS = 400;

const snap = (m: Minutes) => Math.round(m / SNAP_MINUTES) * SNAP_MINUTES;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const px = (n: number) => `${n}px`;

export class DragController {
	private gesture: Gesture | null = null;
	private pointerId = -1;
	private canDrag = false;
	private started = false;
	private startX = 0;
	private startY = 0;
	private lastX = 0;
	private lastY = 0;
	private target: Slot | null = null;
	private createRange: { start: Minutes; end: Minutes } | null = null;
	private resizeTo: Minutes | null = null;
	/** The last press without movement, to spot a second one on the same block. */
	private lastTap: { key: string; time: number } | null = null;
	private overlayEl: HTMLElement | null = null;
	private edgeTimer: number | null = null;
	private edgeDir = 0;
	/** Window the gesture started in (the view may live in a popout window). */
	private win: Window = window;

	constructor(private readonly host: DragHost) {}

	get active(): boolean {
		return this.gesture !== null;
	}

	/** pointerdown on a block in the grid. Classes are only draggable when the view says so (edit mode). */
	beginBlock(evt: PointerEvent, entry: ResolvedBlock, el: HTMLElement, draggable = !entry.fixed): void {
		const col = this.host.columns.find((c) => c.el === el.parentElement);
		if (!col || entry.start === null) return;
		const grab = this.minuteAt(col.el, evt.clientY) - entry.start;
		this.begin(evt, { kind: 'move', entry, sourceEl: el, grab }, draggable);
	}

	/** pointerdown on a chip in the unplaced strip. */
	beginChip(evt: PointerEvent, entry: ResolvedBlock, el: HTMLElement): void {
		this.begin(evt, { kind: 'place', entry, sourceEl: el, grab: 0 }, true);
	}

	/** pointerdown on a category in the edit-mode palette. */
	beginAdd(evt: PointerEvent, item: DragItem, el: HTMLElement): void {
		this.begin(evt, { kind: 'add', item, sourceEl: el, grab: 0 }, true);
	}

	/** pointerdown on a block's resize handle (edit mode). */
	beginResize(evt: PointerEvent, entry: ResolvedBlock, blockEl: HTMLElement): void {
		const col = this.host.columns.find((c) => c.el === blockEl.parentElement);
		if (!col || entry.start === null) return;
		this.begin(evt, { kind: 'resize', entry, sourceEl: blockEl, colEl: col.el }, true);
	}

	/** pointerdown on empty space in a day column. */
	beginCreate(evt: PointerEvent, date: DateStr, colEl: HTMLElement): void {
		const anchor = Math.floor(this.minuteAt(colEl, evt.clientY) / SNAP_MINUTES) * SNAP_MINUTES;
		this.begin(evt, { kind: 'create', date, colEl, anchor }, true);
	}

	/** Abandons the current gesture without applying it (Esc, view closing). */
	cancel(): void {
		if (this.gesture) this.finish();
	}

	private begin(evt: PointerEvent, gesture: Gesture, draggable: boolean): void {
		if (this.gesture || evt.button !== 0) return;
		this.gesture = gesture;
		this.pointerId = evt.pointerId;
		this.canDrag = draggable && evt.pointerType !== 'touch';
		this.started = false;
		this.startX = this.lastX = evt.clientX;
		this.startY = this.lastY = evt.clientY;
		this.target = null;
		this.createRange = null;
		this.resizeTo = null;
		// Stops text selection while dragging; touch keeps its default so it can scroll.
		if (evt.pointerType !== 'touch') evt.preventDefault();
		this.win = this.host.contentEl.win;
		this.win.addEventListener('pointermove', this.onPointerMove);
		this.win.addEventListener('pointerup', this.onPointerUp);
		this.win.addEventListener('pointercancel', this.onPointerCancel);
		this.win.addEventListener('keydown', this.onKeyDown, true);
		this.win.addEventListener('blur', this.onPointerCancel);
	}

	private finish(): void {
		this.win.removeEventListener('pointermove', this.onPointerMove);
		this.win.removeEventListener('pointerup', this.onPointerUp);
		this.win.removeEventListener('pointercancel', this.onPointerCancel);
		this.win.removeEventListener('keydown', this.onKeyDown, true);
		this.win.removeEventListener('blur', this.onPointerCancel);
		if (this.edgeTimer !== null) this.win.clearInterval(this.edgeTimer);
		this.edgeTimer = null;
		this.overlayEl?.remove();
		this.overlayEl = null;
		if (this.gesture && this.gesture.kind !== 'create') this.gesture.sourceEl.removeClass('is-drag-source');
		this.host.contentEl.removeClass('is-dragging', 'is-resizing');
		this.gesture = null;
		this.host.onGestureEnd();
	}

	private readonly onPointerMove = (evt: PointerEvent) => {
		if (evt.pointerId !== this.pointerId || !this.gesture) return;
		this.lastX = evt.clientX;
		this.lastY = evt.clientY;
		if (!this.started) {
			if (Math.hypot(evt.clientX - this.startX, evt.clientY - this.startY) < DRAG_THRESHOLD_PX) return;
			// Movement on something that can't be dragged (a class, or touch scrolling) is not a click either.
			if (!this.canDrag) {
				this.finish();
				return;
			}
			this.started = true;
			this.lastTap = null;
			this.host.contentEl.addClass(this.gesture.kind === 'resize' ? 'is-resizing' : 'is-dragging');
			if (this.gesture.kind !== 'create') this.gesture.sourceEl.addClass('is-drag-source');
		}
		evt.preventDefault();
		this.updateEdgeScroll(evt.clientY);
		this.update();
	};

	private readonly onPointerUp = (evt: PointerEvent) => {
		if (evt.pointerId !== this.pointerId || !this.gesture) return;
		const { gesture, started, target, createRange, resizeTo } = this;
		this.finish();
		if (!started) {
			if (gesture.kind === 'move' || gesture.kind === 'place') this.tap(gesture.entry);
			else if (gesture.kind === 'add') this.host.onAdd(gesture.item, null);
		} else if (gesture.kind === 'create') {
			if (createRange) this.host.onCreate(gesture.date, createRange.start, createRange.end - createRange.start);
		} else if (gesture.kind === 'resize') {
			if (resizeTo !== null && resizeTo !== gesture.entry.duration) this.host.onStretch(gesture.entry, resizeTo);
		} else if (target) {
			if (gesture.kind === 'add') this.host.onAdd(gesture.item, target);
			else this.host.onDrop(gesture.entry, target);
		}
	};

	private readonly onPointerCancel = () => {
		this.cancel();
	};

	private readonly onKeyDown = (evt: KeyboardEvent) => {
		if (evt.key !== 'Escape' || !this.gesture) return;
		evt.preventDefault();
		evt.stopPropagation();
		this.cancel();
	};

	/** A press without movement. A second one on the same block soon after is a double-click. */
	private tap(entry: ResolvedBlock): void {
		const now = Date.now();
		if (this.lastTap?.key === entry.key && now - this.lastTap.time < DOUBLE_CLICK_MS) {
			this.lastTap = null;
			this.host.onDoubleClick(entry);
		} else {
			this.lastTap = { key: entry.key, time: now };
		}
	}

	/** Recomputes the drop target / selection / new length from the last pointer position. */
	private update(): void {
		const g = this.gesture;
		if (!g) return;
		const { start: visStart, end: visEnd } = this.host.visible;

		if (g.kind === 'create') {
			const cur = clamp(snap(this.minuteAt(g.colEl, this.lastY)), visStart, visEnd);
			let start = Math.min(g.anchor, cur);
			let end = cur > g.anchor ? cur : g.anchor + SNAP_MINUTES;
			start = clamp(start, visStart, visEnd - SNAP_MINUTES);
			end = clamp(end, start + SNAP_MINUTES, visEnd);
			this.createRange = { start, end };
			this.drawSelection(g.colEl, start, end);
			return;
		}

		if (g.kind === 'resize') {
			const start = g.entry.start ?? 0;
			const latest = Math.max(Math.min(visEnd, MINUTES_PER_DAY), start + SNAP_MINUTES);
			const end = clamp(snap(this.minuteAt(g.colEl, this.lastY)), start + SNAP_MINUTES, latest);
			this.resizeTo = end - start;
			this.drawPreview(g.colEl, { ...g.entry, duration: end - start }, start, g.sourceEl);
			return;
		}

		const col = this.columnAt(this.lastX, this.lastY, g.kind === 'move');
		if (!col) {
			this.target = null;
			this.overlayEl?.remove();
			this.overlayEl = null;
			return;
		}
		const item = g.kind === 'add' ? g.item : g.entry;
		const latest = Math.min(Math.max(visStart, visEnd - item.duration), MINUTES_PER_DAY - item.duration);
		const start = clamp(snap(this.minuteAt(col.el, this.lastY) - g.grab), Math.min(visStart, latest), latest);
		this.target = { date: col.date, start };
		this.drawPreview(col.el, item, start);
	}

	private minuteAt(colEl: HTMLElement, clientY: number): Minutes {
		const rect = colEl.getBoundingClientRect();
		return this.host.visible.start + ((clientY - rect.top) / HOUR_HEIGHT) * 60;
	}

	/**
	 * The day column under the pointer. Moving a block snaps to the nearest column even
	 * outside the grid; placing a chip needs the pointer over the grid itself.
	 */
	private columnAt(x: number, y: number, nearest: boolean): DayColumn | null {
		const cols = this.host.columns;
		const first = cols[0];
		const last = cols[cols.length - 1];
		if (!first || !last) return null;
		if (!nearest) {
			const area = this.host.scrollEl.getBoundingClientRect();
			if (y < area.top || y > area.bottom) return null;
		}
		for (const col of cols) {
			const r = col.el.getBoundingClientRect();
			if (x >= r.left && x < r.right) return col;
		}
		if (!nearest) return null;
		return x < first.el.getBoundingClientRect().left ? first : last;
	}

	private overlay(colEl: HTMLElement, cls: string): HTMLElement {
		if (this.overlayEl?.parentElement !== colEl) {
			this.overlayEl?.remove();
			this.overlayEl = colEl.createDiv({ cls });
		}
		return this.overlayEl;
	}

	/** A preview of `item` at `start`. Pass `laneOf` to keep the preview in that block's lane. */
	private drawPreview(colEl: HTMLElement, item: DragItem, start: Minutes, laneOf?: HTMLElement): void {
		const el = this.overlay(colEl, 'bs-block is-upcoming bs-preview');
		const height = (item.duration / 60) * HOUR_HEIGHT - 2;
		el.setCssProps({
			'--bs-color': this.host.colorFor(item),
			top: px(((start - this.host.visible.start) / 60) * HOUR_HEIGHT),
			height: px(height),
		});
		if (laneOf) el.setCssProps({ left: laneOf.style.left, width: laneOf.style.width });
		el.toggleClass('is-compact', height < 30);
		el.empty();
		el.createDiv({ cls: 'bs-block-title', text: item.title });
		if (height >= 30) {
			el.createDiv({
				cls: 'bs-block-time',
				text: `${formatTime(start)}–${formatTime(start + item.duration)} · ${formatDuration(item.duration)}`,
			});
		}
	}

	private drawSelection(colEl: HTMLElement, start: Minutes, end: Minutes): void {
		const el = this.overlay(colEl, 'bs-selection');
		el.setCssProps({
			top: px(((start - this.host.visible.start) / 60) * HOUR_HEIGHT),
			height: px(((end - start) / 60) * HOUR_HEIGHT - 2),
		});
		el.setText(`${formatTime(start)}–${formatTime(end)} · ${formatDuration(end - start)}`);
	}

	/** Keeps scrolling while the pointer rests near the top or bottom edge of the grid. */
	private updateEdgeScroll(clientY: number): void {
		const area = this.host.scrollEl.getBoundingClientRect();
		const header = this.host.scrollEl.querySelector('.bs-day-head');
		const top = header ? header.getBoundingClientRect().bottom : area.top;
		this.edgeDir = clientY < top + EDGE_ZONE_PX ? -1 : clientY > area.bottom - EDGE_ZONE_PX ? 1 : 0;
		if (this.edgeDir === 0 && this.edgeTimer !== null) {
			this.win.clearInterval(this.edgeTimer);
			this.edgeTimer = null;
		} else if (this.edgeDir !== 0 && this.edgeTimer === null) {
			this.edgeTimer = this.win.setInterval(() => {
				this.host.scrollEl.scrollTop += this.edgeDir * EDGE_SCROLL_STEP_PX;
				this.update();
			}, 16);
		}
	}
}
