/** Figures the dashboard derives from /tasks/list. */
import type { Schema } from '#lib/api/index.js';
import { parseTime } from '#lib/util/format.js';
import { endpointLabel } from '#lib/util/operations.js';

type TaskRecord = Schema<'TaskRecord'>;

export interface HourBucket {
	/** Start of the hour. */
	start: Date;
	completed: number;
	/** Cancelled or interrupted. */
	stopped: number;
	failed: number;
}

/** Tasks that finished in each of the last `hours` hours, by outcome, oldest first. */
export function hourlyOutcomes(tasks: TaskRecord[], now = Date.now(), hours = 24): HourBucket[] {
	const hour = 3_600_000;
	const end = Math.floor(now / hour) * hour + hour;
	const start = end - hours * hour;
	const buckets: HourBucket[] = Array.from({ length: hours }, (_, i) => ({
		start: new Date(start + i * hour),
		completed: 0,
		stopped: 0,
		failed: 0
	}));
	for (const t of tasks) {
		const finished = parseTime(t.finished_at)?.getTime();
		if (finished === undefined || finished < start || finished >= end) continue;
		const b = buckets[Math.floor((finished - start) / hour)];
		if (t.state === 'completed') b.completed++;
		else if (t.state === 'failed') b.failed++;
		else if (t.state === 'cancelled' || t.state === 'interrupted') b.stopped++;
	}
	return buckets;
}

export interface OperationDuration {
	label: string;
	/** Mean run time in seconds (started -> finished) of completed tasks. */
	mean: number;
	count: number;
}

/** Mean run time of completed tasks per operation, slowest first. */
export function durationsByOperation(tasks: TaskRecord[], limit = 8): OperationDuration[] {
	const acc = new Map<string, { total: number; count: number }>();
	for (const t of tasks) {
		if (t.state !== 'completed') continue;
		const a = parseTime(t.started_at)?.getTime();
		const b = parseTime(t.finished_at)?.getTime();
		if (a === undefined || b === undefined || b < a) continue;
		const label = endpointLabel(t.endpoint);
		const e = acc.get(label) ?? { total: 0, count: 0 };
		e.total += (b - a) / 1000;
		e.count++;
		acc.set(label, e);
	}
	return [...acc.entries()]
		.map(([label, e]) => ({ label, mean: e.total / e.count, count: e.count }))
		.sort((x, y) => y.mean - x.mean)
		.slice(0, limit);
}

/** The most recent failed tasks. */
export function recentFailures(tasks: TaskRecord[], limit = 5): TaskRecord[] {
	return tasks.filter((t) => t.state === 'failed').slice(0, limit);
}
