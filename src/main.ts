/**
 * Block Scheduler: a weekly timetable of time blocks you can move around freely but
 * must still complete. This file only wires the plugin together: store, view,
 * ribbon icon, commands, settings tab, and the stats file.
 */
import { normalizePath, Notice, Plugin } from 'obsidian';
import { PLUGIN_ICON, VIEW_TYPE_BLOCK_SCHEDULER } from './constants';
import { toDateStr } from './model/dates';
import type { StatsRecord } from './model/stats';
import { SchedulerStore } from './store';
import { BlockModal, newDraft } from './ui/block-modal';
import { BlockSchedulerSettingTab } from './ui/settings-tab';
import { BlockSchedulerView } from './ui/view';

/** How often to check whether a day has ended and should be written to the stats. */
const STATS_CHECK_MS = 10 * 60_000;

export default class BlockSchedulerPlugin extends Plugin {
	store!: SchedulerStore;
	private statsWrites: Promise<void> = Promise.resolve();

	async onload(): Promise<void> {
		this.store = new SchedulerStore({
			load: () => this.loadData(),
			save: async (data) => {
				try {
					await this.saveData(data);
				} catch (err) {
					console.error('Block Scheduler: could not save data.json', err);
					new Notice('Block Scheduler could not save your changes.');
				}
			},
			log: (record) => this.appendStats(record),
		});
		await this.store.load();
		this.store.recordFinishedDays();
		this.registerInterval(window.setInterval(() => this.store.recordFinishedDays(), STATS_CHECK_MS));

		this.registerView(VIEW_TYPE_BLOCK_SCHEDULER, (leaf) => new BlockSchedulerView(leaf, this.store));
		this.addRibbonIcon(PLUGIN_ICON, 'Open Block Scheduler', () => void this.activateView());

		this.addCommand({
			id: 'open',
			// Named as specified, so typing "open block scheduler" finds it in the palette.
			name: 'Open Block Scheduler',
			callback: () => void this.activateView(),
		});
		this.addCommand({
			id: 'new-block',
			name: 'New block',
			callback: () => this.newBlock(),
		});
		this.addCommand({
			id: 'toggle-edit-mode',
			name: 'Toggle edit mode',
			callback: () => void this.withView((view) => view.toggleEditMode()),
		});
		this.addCommand({
			id: 'go-to-today',
			name: 'Go to today',
			callback: () => void this.withView((view) => view.goToToday()),
		});
		this.addCommand({
			id: 'next-week',
			name: 'Next week',
			callback: () => void this.withView((view) => view.shiftWeek(1)),
		});
		this.addCommand({
			id: 'previous-week',
			name: 'Previous week',
			callback: () => void this.withView((view) => view.shiftWeek(-1)),
		});

		this.addSettingTab(new BlockSchedulerSettingTab(this.app, this, this.store));
	}

	/** data.json changed outside this session (e.g. synced from another device). */
	async onExternalSettingsChange(): Promise<void> {
		await this.store.load();
	}

	/**
	 * Appends one record to stats.jsonl in the plugin folder, as a line of JSON. Nothing
	 * reads it; it's kept in case statistics are wanted later. Writes are queued so lines
	 * never interleave, and a failed write never gets in the way of the timetable.
	 */
	private appendStats(record: StatsRecord): void {
		const dir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
		const path = normalizePath(`${dir}/stats.jsonl`);
		const line = `${JSON.stringify(record)}\n`;
		this.statsWrites = this.statsWrites
			.then(async () => {
				const adapter = this.app.vault.adapter;
				if (await adapter.exists(path)) await adapter.append(path, line);
				else await adapter.write(path, line);
			})
			.catch((err) => console.error('Block Scheduler: could not write stats', err));
	}

	/** Reveals the timetable, opening it in a new tab if it isn't open yet. */
	async activateView(): Promise<BlockSchedulerView | null> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(VIEW_TYPE_BLOCK_SCHEDULER)[0];
		if (!leaf) {
			leaf = workspace.getLeaf('tab');
			await leaf.setViewState({ type: VIEW_TYPE_BLOCK_SCHEDULER, active: true });
		}
		await workspace.revealLeaf(leaf);
		return leaf.view instanceof BlockSchedulerView ? leaf.view : null;
	}

	private async withView(action: (view: BlockSchedulerView) => void): Promise<void> {
		const view = await this.activateView();
		if (view) action(view);
	}

	private newBlock(): void {
		const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_BLOCK_SCHEDULER)[0];
		if (leaf?.view instanceof BlockSchedulerView) {
			leaf.view.openNewBlock();
			return;
		}
		const draft = newDraft(this.store, toDateStr(new Date()));
		new BlockModal(this.app, this.store, { mode: 'new', draft }).open();
	}
}
