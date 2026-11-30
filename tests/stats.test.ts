import { afterEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '../src/model/migrate';
import { moveBlock, setDone } from '../src/model/mutations';
import { dayRecord, daysToRecord, statsBlock, type DayRecord, type StatsEvent, type StatsRecord } from '../src/model/stats';
import type { SchedulerData } from '../src/model/types';
import { SchedulerStore } from '../src/store';
import { at, classRoutine, makeData, oneTime, routine } from './helpers';

const MON = '2026-10-26';
const TUE = '2026-10-27';
const WED = '2026-10-28';

describe('day records', () => {
	it('records how each block on a day turned out', () => {
		const data = makeData({
			blocks: [
				oneTime({ id: 'done', date: TUE, start: 540, done: true }),
				oneTime({ id: 'missed', title: '', date: TUE, start: 600 }),
				oneTime({ id: 'light', categoryId: 'light', date: TUE, start: 660 }),
				oneTime({ id: 'away', date: TUE, start: 720 }),
				oneTime({ id: 'unplaced', date: TUE, start: null }),
			],
			routines: [classRoutine({ id: 'maths', days: [1], start: 480 }), routine({ id: 'r', days: [1], start: 900 })],
		});
		moveBlock(data, { kind: 'oneTime', id: 'away' }, { date: WED, start: 720 });
		setDone(data, { kind: 'routine', routineId: 'r', date: TUE }, true);

		const record = dayRecord(data, TUE, at(WED, '09:00'), 'now');
		expect(record).toMatchObject({ type: 'day', date: TUE, week: 'A', recordedAt: 'now' });
		const summary = record.blocks.map((b) => [b.id, b.kind, b.state, b.markedDone, b.autoDone]);
		expect(summary).toEqual([
			['maths', 'class', 'done', false, true],
			['done', 'one-time', 'done', true, false],
			['missed', 'one-time', 'missed', false, false],
			['light', 'one-time', 'done', false, true],
			['away', 'one-time', 'moved', false, false],
			['r', 'routine', 'done', true, false],
			['unplaced', 'one-time', 'missed', false, false],
		]);
		const byId = (id: string) => record.blocks.find((b) => b.id === id);
		expect(byId('missed')?.title).toBe('Deep');
		expect(byId('away')).toMatchObject({ slot: { date: TUE, start: 720 }, movedTo: { date: WED, start: 720 } });
		expect(byId('r')?.date).toBe(TUE);
		expect(byId('unplaced')?.slot).toBeNull();
	});

	it('lists the ended days not recorded yet, and never today', () => {
		expect(daysToRecord(MON, WED)).toEqual([TUE]);
		expect(daysToRecord(TUE, WED)).toEqual([]);
		expect(daysToRecord(WED, WED)).toEqual([]);
		expect(daysToRecord('2020-01-01', WED)).toHaveLength(400);
	});

	it('starts recording with the day stats were added', () => {
		expect(migrate(null, WED).statsThrough).toBe(TUE);
		expect(migrate({ version: 2 }, WED).statsThrough).toBe(TUE);
		expect(migrate({ version: 3, statsThrough: MON }, WED).statsThrough).toBe(MON);
	});

	it('describes a moved routine occurrence where it sits now', () => {
		const data = makeData({ routines: [routine({ id: 'r', title: 'Run', days: [1], start: 540 })] });
		moveBlock(data, { kind: 'routine', routineId: 'r', date: TUE }, { date: WED, start: 600 });
		expect(statsBlock(data, { kind: 'routine', routineId: 'r', date: TUE })).toEqual({
			id: 'r',
			kind: 'routine',
			date: TUE,
			title: 'Run',
			categoryId: 'steady',
			duration: 60,
			slot: { date: WED, start: 600 },
		});
	});
});

describe('store stats', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	function storeWith(data: SchedulerData) {
		const records: StatsRecord[] = [];
		const saves: SchedulerData[] = [];
		const store = new SchedulerStore({
			load: () => Promise.resolve(data),
			save: (d) => {
				saves.push(structuredClone(d));
				return Promise.resolve();
			},
			log: (r) => records.push(r),
		});
		return { store, records, saves };
	}

	it('logs each change, describing the block as it was', async () => {
		const { store, records } = storeWith(makeData({ blocks: [oneTime({ id: 'b', date: TUE, start: 540 })] }));
		await store.load();
		const ref = { kind: 'oneTime' as const, id: 'b' };
		void store.toggleDone(ref);
		void store.toggleDone(ref);
		void store.move(ref, { date: WED, start: 600 });
		void store.resize(ref, 90);
		void store.deleteBlock('b');
		const events = records as StatsEvent[];
		expect(events.map((e) => e.action)).toEqual(['done', 'undone', 'move', 'resize', 'delete']);
		expect(events[2]).toMatchObject({ block: { slot: { date: TUE, start: 540 } }, to: { date: WED, start: 600 } });
		expect(events[3]).toMatchObject({ block: { duration: 60 }, length: 90 });
		expect(events[4]?.block.slot).toEqual({ date: WED, start: 600 });
		expect(events.every((e) => e.type === 'event' && typeof e.at === 'string')).toBe(true);
	});

	it('writes each finished day once and remembers it in data.json', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 9, 28, 9, 0)); // Wed 28 Oct, 09:00 local
		const data = { ...makeData({ blocks: [oneTime({ id: 'b', date: TUE, start: 540 })] }), statsThrough: MON };
		const { store, records, saves } = storeWith(data);
		await store.load();
		store.recordFinishedDays();
		store.recordFinishedDays();
		const days = records.filter((r): r is DayRecord => r.type === 'day');
		expect(days.map((d) => d.date)).toEqual([TUE]);
		expect(days[0]?.blocks.map((b) => b.state)).toEqual(['missed']);
		await Promise.resolve();
		expect(saves[saves.length - 1]?.statsThrough).toBe(TUE);
	});
});
