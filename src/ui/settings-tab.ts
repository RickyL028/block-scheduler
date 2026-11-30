/**
 * Settings: visible hours, the Week A start date, categories, and the class cycle
 * editor (two rows, Week A and Week B, with seven day columns each).
 */
import { PluginSettingTab, Setting, setIcon, setTooltip, type App } from 'obsidian';
import { CLASS_CATEGORY_ID } from '../constants';
import { weekLabel } from '../model/cycle';
import {
	addDays,
	formatDateShort,
	formatTime,
	formatWeekRange,
	isValidDate,
	startOfWeek,
	toDateStr,
	WEEKDAYS_SHORT,
} from '../model/dates';
import { removeCycleDay } from '../model/mutations';
import { displayTitle } from '../model/schedule';
import type { Category, Routine } from '../model/types';
import { uid, type SchedulerStore } from '../store';
import { BlockModal, ConfirmModal } from './block-modal';

const NEW_CATEGORY_COLOR = '#c49cff';

/*
 * Uses the classic display() API rather than 1.13's getSettingDefinitions(): it works on
 * older Obsidian versions too and can host the custom class-cycle grid.
 */
export class BlockSchedulerSettingTab extends PluginSettingTab {
	private categoriesEl!: HTMLElement;
	private cycleEl!: HTMLElement;

	constructor(
		app: App,
		plugin: ConstructorParameters<typeof PluginSettingTab>[1],
		private readonly store: SchedulerStore,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass('bs-settings');

		this.renderTimetable(containerEl);

		new Setting(containerEl)
			.setName('Categories')
			.setDesc('Auto-done categories are never missed: once a block’s time is over, it counts as done.')
			.setHeading();
		this.categoriesEl = containerEl.createDiv();
		this.renderCategories();

		new Setting(containerEl)
			.setName('Class cycle')
			.setDesc('Classes repeat on these days of the two-week cycle. Select a class to edit it.')
			.setHeading();
		this.cycleEl = containerEl.createDiv('bs-cycle');
		this.renderCycle();
	}

	private renderTimetable(el: HTMLElement): void {
		const settings = this.store.data.settings;
		new Setting(el).setName('Timetable').setHeading();

		new Setting(el)
			.setName('Day starts at')
			.setDesc('First hour shown in the grid.')
			.addDropdown((dropdown) => {
				for (let h = 0; h < 24; h++) dropdown.addOption(String(h), formatTime(h * 60));
				dropdown.setValue(String(settings.dayStartHour)).onChange((value) => {
					const hour = Number(value);
					void this.store.update((d) => {
						d.settings.dayStartHour = hour;
						if (d.settings.dayEndHour <= hour) d.settings.dayEndHour = hour + 1;
					});
					this.display();
				});
			});

		new Setting(el)
			.setName('Day ends at')
			.setDesc('Last hour shown in the grid. Blocks outside these hours still show; the grid grows to fit them.')
			.addDropdown((dropdown) => {
				for (let h = settings.dayStartHour + 1; h <= 24; h++) dropdown.addOption(String(h), formatTime(h * 60));
				dropdown.setValue(String(settings.dayEndHour)).onChange((value) => {
					const hour = Number(value);
					void this.store.update((d) => {
						d.settings.dayEndHour = hour;
					});
				});
			});

		const weekA = new Setting(el).setName('Week A starts on');
		const describeWeekA = () => {
			const today = toDateStr(new Date());
			const start = this.store.data.settings.weekAStart;
			weekA.setDesc(
				`Week A begins ${formatDateShort(start)}. A date you pick snaps to the Monday of its week. ` +
					`This week (${formatWeekRange(startOfWeek(today))}) is Week ${weekLabel(today, start)}.`,
			);
		};
		describeWeekA();
		weekA.addText((text) => {
			text.inputEl.type = 'date';
			text.setValue(settings.weekAStart);
			text.inputEl.addEventListener('change', () => {
				const value = text.inputEl.value;
				if (!isValidDate(value)) return;
				const monday = startOfWeek(value);
				void this.store.update((d) => {
					d.settings.weekAStart = monday;
				});
				describeWeekA();
			});
		});
	}

	private renderCategories(): void {
		const el = this.categoriesEl;
		el.empty();
		for (const category of this.store.data.categories) {
			const row = new Setting(el).setClass('bs-category-row');
			// Look the category up on each edit: data.json may have been reloaded since this rendered.
			const edit = (change: (c: Category) => void) =>
				void this.store.update((d) => {
					const current = d.categories.find((c) => c.id === category.id);
					if (current) change(current);
				});
			row.addColorPicker((picker) =>
				picker.setValue(category.color).onChange((color) => edit((c) => (c.color = color))),
			);
			row.addText((text) =>
				text
					.setPlaceholder('Name')
					.setValue(category.name)
					.onChange((name) => {
						if (name.trim()) edit((c) => (c.name = name.trim()));
					}),
			);
			if (category.id === CLASS_CATEGORY_ID) {
				row.controlEl.createSpan({ cls: 'bs-category-note', text: 'Built in: routines here are classes' });
			} else {
				row.controlEl.createSpan({ cls: 'bs-category-note', text: 'Auto-done' });
				row.addToggle((toggle) =>
					toggle
						.setTooltip('Never missed: counts as done once its time is over')
						.setValue(category.autoDone)
						.onChange((on) => edit((c) => (c.autoDone = on))),
				);
				row.addExtraButton((button) =>
					button
						.setIcon('trash-2')
						.setTooltip('Delete category')
						.onClick(() => this.deleteCategory(category)),
				);
			}
		}
		new Setting(el).addButton((button) =>
			button.setButtonText('Add category').onClick(() => {
				void this.store.update((d) => {
					d.categories.push({ id: uid(), name: 'New category', color: NEW_CATEGORY_COLOR, autoDone: false });
				});
				this.renderCategories();
			}),
		);
	}

	private deleteCategory(category: Category): void {
		const data = this.store.data;
		const uses =
			data.blocks.filter((b) => b.categoryId === category.id).length +
			data.routines.filter((r) => r.categoryId === category.id).length;
		const remove = () => {
			void this.store.update((d) => {
				d.categories = d.categories.filter((c) => c.id !== category.id);
			});
			this.renderCategories();
		};
		if (!uses) return remove();
		new ConfirmModal(this.app, {
			title: `Delete “${category.name}”?`,
			message: `${uses} block${uses === 1 ? '' : 's'} or routine${uses === 1 ? '' : 's'} use this category. They will show in grey until you give them another one.`,
			confirmText: 'Delete',
			onConfirm: remove,
		}).open();
	}

	private renderCycle(): void {
		const el = this.cycleEl;
		el.empty();
		const classes = this.store.data.routines
			.filter((r) => r.categoryId === CLASS_CATEGORY_ID)
			.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
		el.setCssProps({ '--bs-color': this.store.color(CLASS_CATEGORY_ID) });

		el.createDiv('bs-cycle-corner');
		for (const day of WEEKDAYS_SHORT) el.createDiv({ cls: 'bs-cycle-head', text: day });
		for (const week of [0, 1]) {
			el.createDiv({ cls: 'bs-cycle-week', text: week === 0 ? 'Week A' : 'Week B' });
			for (let weekday = 0; weekday < 7; weekday++) {
				const index = week * 7 + weekday;
				const cell = el.createDiv('bs-cycle-cell');
				for (const c of classes.filter((r) => r.days.includes(index))) this.renderCycleItem(cell, c, index);
				const add = cell.createEl('button', { cls: 'clickable-icon bs-cycle-add' });
				setIcon(add, 'plus');
				setTooltip(add, 'Add class');
				add.addEventListener('click', () => this.addClass(index));
			}
		}
	}

	private renderCycleItem(cell: HTMLElement, routine: Routine, index: number): void {
		const item = cell.createDiv('bs-cycle-item');
		const title = displayTitle(this.store.data, routine.title, routine.categoryId);
		item.createSpan({ cls: 'bs-cycle-time', text: formatTime(routine.start) });
		item.createSpan({ cls: 'bs-cycle-title', text: title });
		setTooltip(item, `${title}\n${formatTime(routine.start)}–${formatTime(routine.start + routine.duration)}`);
		item.addEventListener('click', () => {
			new BlockModal(this.app, this.store, { mode: 'edit-routine', routine }, () => this.renderCycle()).open();
		});
		const remove = item.createSpan('bs-cycle-remove');
		setIcon(remove, 'x');
		setTooltip(remove, routine.days.length > 1 ? 'Remove from this day' : 'Delete class');
		remove.addEventListener('click', (evt) => {
			evt.stopPropagation();
			void this.store.update((d) => removeCycleDay(d, routine.id, index));
			this.renderCycle();
		});
	}

	private addClass(index: number): void {
		// Date only matters for the editor's context; classes have no start date.
		const today = toDateStr(new Date());
		const draft = {
			kind: 'routine' as const,
			title: '',
			categoryId: CLASS_CATEGORY_ID,
			duration: 60,
			date: addDays(startOfWeek(today), index % 7),
			start: 9 * 60,
			days: [index],
			finishBy: 'next' as const,
			allowSplit: false,
		};
		new BlockModal(this.app, this.store, { mode: 'new', draft, heading: 'New class' }, () => this.renderCycle()).open();
	}
}
