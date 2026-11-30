/**
 * SchedulerStore owns the plugin's data. It loads data.json through migrate(), runs
 * the pure mutations from model/mutations.ts, saves, and tells open views to re-render.
 * It also hands a stats record (model/stats.ts) to `log` for each change it makes, and
 * for each day that has ended. It deliberately doesn't import 'obsidian'; main.ts
 * supplies load/save/log.
 */
import { CLASS_CATEGORY_ID, FALLBACK_COLOR, SCHEMA_VERSION } from './constants';
import { nowMoment, toDateStr } from './model/dates';
import { migrate } from './model/migrate';
import * as ops from './model/mutations';
import {
	dayRecord,
	daysToRecord,
	routineBlock,
	statsBlock,
	statsEvent,
	type StatsAction,
	type StatsEvent,
	type StatsRecord,
} from './model/stats';
import type { BlockRef, Category, DateStr, Minutes, SchedulerData, Slot } from './model/types';

export interface Persistence {
	load(): Promise<unknown>;
	save(data: SchedulerData): Promise<void>;
	/** Stores one stats record. Nothing reads them back. */
	log?(record: StatsRecord): void;
}

/** What a stats event is about: a one-time block or occurrence, or a whole routine. */
type Subject = BlockRef | { routineId: string };

/** Short unique id for new blocks, routines and categories. */
export function uid(): string {
	return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export class SchedulerStore {
	data: SchedulerData;
	private readonly listeners = new Set<() => void>();
	private saving: Promise<void> = Promise.resolve();

	constructor(private readonly io: Persistence) {
		this.data = migrate(null, toDateStr(new Date()));
	}

	/** (Re)loads data.json, e.g. on startup or after it changed on another device. */
	async load(): Promise<void> {
		const raw: unknown = await this.io.load();
		this.data = migrate(raw, toDateStr(new Date()));
		this.emit();
		// Save what migrate() filled in (e.g. when stats start), so it doesn't move on the next load.
		const version = typeof raw === 'object' && raw !== null ? (raw as { version?: unknown }).version : undefined;
		if (version !== SCHEMA_VERSION) await this.persist();
	}

	/** Writes a day record for each day that has ended since the last one written. */
	recordFinishedDays(): void {
		if (!this.io.log) return;
		const now = nowMoment();
		const days = daysToRecord(this.data.statsThrough, now.date);
		const last = days[days.length - 1];
		if (!last) return;
		const recordedAt = new Date().toISOString();
		for (const date of days) this.io.log(dayRecord(this.data, date, now, recordedAt));
		void this.update((d) => {
			d.statsThrough = last;
		});
	}

	/** Subscribes to changes. Returns the unsubscribe function. */
	onChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	/** Applies a mutation, re-renders listeners, then saves. */
	update(mutate: (data: SchedulerData) => void): Promise<void> {
		mutate(this.data);
		this.emit();
		return this.persist();
	}

	category(id: string): Category | undefined {
		return this.data.categories.find((c) => c.id === id);
	}

	color(categoryId: string): string {
		return this.category(categoryId)?.color ?? FALLBACK_COLOR;
	}

	isClassCategory(categoryId: string): boolean {
		return categoryId === CLASS_CATEGORY_ID;
	}

	// Each change below logs a stats event: before the change, so it describes the block as
	// it was, except create/edit, which log the result.

	/** Adds a block or routine from an editor draft. Pass `id` to know its key before it renders. */
	create(draft: ops.BlockDraft, id = uid()): Promise<void> {
		const saved = this.update((d) => ops.createFromDraft(d, draft, id, toDateStr(new Date())));
		this.log('create', draft.kind === 'oneTime' ? { kind: 'oneTime', id } : { routineId: id });
		return saved;
	}

	/** Applies the block editor to a one-time block. */
	editBlock(id: string, draft: ops.BlockDraft): Promise<void> {
		const saved = this.update((d) => {
			const block = ops.findBlock(d, id);
			if (block) ops.applyDraftToBlock(block, draft);
		});
		this.log('edit', { kind: 'oneTime', id });
		return saved;
	}

	/** Applies the block editor to a routine (all of its occurrences). */
	editRoutine(id: string, draft: ops.BlockDraft): Promise<void> {
		const saved = this.update((d) => {
			const routine = ops.findRoutine(d, id);
			if (routine) ops.applyDraftToRoutine(routine, draft);
		});
		this.log('edit', { routineId: id });
		return saved;
	}

	move(ref: BlockRef, to: Slot): Promise<void> {
		this.log('move', ref, { to });
		return this.update((d) => ops.moveBlock(d, ref, to));
	}

	replan(id: string, to: Slot): Promise<void> {
		this.log('replan', { kind: 'oneTime', id }, { to });
		return this.update((d) => ops.replanBlock(d, id, to));
	}

	replanRoutine(routineId: string, date: DateStr, to: Slot): Promise<void> {
		this.log('replan', { kind: 'routine', routineId, date }, { to });
		return this.update((d) => ops.replanRoutine(d, routineId, date, to));
	}

	removeWeekday(routineId: string, weekday: number): Promise<void> {
		this.log('remove-weekday', { routineId }, { weekday });
		return this.update((d) => ops.removeWeekday(d, routineId, weekday));
	}

	resize(ref: BlockRef, duration: Minutes): Promise<void> {
		this.log('resize', ref, { length: duration });
		return this.update((d) => ops.resizeBlock(d, ref, duration));
	}

	resetMove(ref: BlockRef): Promise<void> {
		this.log('move-back', ref);
		return this.update((d) => ops.resetMove(d, ref));
	}

	toggleDone(ref: BlockRef): Promise<void> {
		this.log(ops.isDone(this.data, ref) ? 'undone' : 'done', ref);
		return this.update((d) => ops.toggleDone(d, ref));
	}

	split(ref: BlockRef): Promise<void> {
		this.log('split', ref);
		return this.update((d) => {
			ops.splitBlock(d, ref, uid);
		});
	}

	skipOccurrence(ref: BlockRef): Promise<void> {
		this.log('skip', ref);
		return this.update((d) => ops.skipOccurrence(d, ref));
	}

	deleteBlock(id: string): Promise<void> {
		this.log('delete', { kind: 'oneTime', id });
		return this.update((d) => ops.deleteOneTime(d, id));
	}

	deleteRoutine(id: string): Promise<void> {
		this.log('delete', { routineId: id });
		return this.update((d) => ops.deleteRoutine(d, id));
	}

	/** Hands a stats event about `subject`, as the data stands now, to `log`. */
	private log(action: StatsAction, subject: Subject, extra: Pick<StatsEvent, 'to' | 'length' | 'weekday'> = {}): void {
		if (!this.io.log) return;
		const block = 'kind' in subject ? statsBlock(this.data, subject) : routineBlock(this.data, subject.routineId);
		if (block) this.io.log(statsEvent(action, block, new Date(), extra));
	}

	/** Saves the data. Saves are queued so they never overlap. */
	private persist(): Promise<void> {
		this.saving = this.saving
			.then(() => this.io.save(this.data))
			.catch((err) => console.error('Block Scheduler: save failed', err));
		return this.saving;
	}

	private emit(): void {
		for (const listener of this.listeners) listener();
	}
}
