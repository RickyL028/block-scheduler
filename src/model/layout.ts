/**
 * Side-by-side layout for overlapping entries in one day column.
 */

export interface LaneItem {
	key: string;
	start: number;
	end: number;
}

export interface LanePosition {
	/** 0-based lane this item sits in. */
	lane: number;
	/** Lanes in its overlap group, so its width is 1 / lanes of the column. */
	lanes: number;
}

/**
 * Greedy interval partitioning: items that overlap get separate lanes, and every item
 * in a connected overlap group shares that group's lane count.
 */
export function assignLanes(items: LaneItem[]): Map<string, LanePosition> {
	const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
	const result = new Map<string, LanePosition>();
	let group: { key: string; lane: number }[] = [];
	let laneEnds: number[] = [];
	let groupEnd = -Infinity;

	const closeGroup = () => {
		for (const g of group) result.set(g.key, { lane: g.lane, lanes: laneEnds.length });
		group = [];
		laneEnds = [];
	};

	for (const item of sorted) {
		if (item.start >= groupEnd) closeGroup();
		let lane = laneEnds.findIndex((end) => end <= item.start);
		if (lane === -1) {
			lane = laneEnds.length;
			laneEnds.push(item.end);
		} else {
			laneEnds[lane] = item.end;
		}
		group.push({ key: item.key, lane });
		groupEnd = group.length === 1 ? item.end : Math.max(groupEnd, item.end);
	}
	closeGroup();
	return result;
}
