import { describe, expect, it } from 'vitest';
import type { Schema } from '#lib/api/index.js';
import { durationsByOperation, hourlyOutcomes } from './metrics';

type TaskRecord = Schema<'TaskRecord'>;

const task = (over: Partial<TaskRecord>): TaskRecord => ({
	pid: 'p',
	endpoint: 'POST /mining/run',
	params: {},
	state: 'completed',
	submitted_at: '2026-12-27T10:00:00',
	started_at: '2026-12-27T10:00:00',
	finished_at: '2026-12-27T10:00:30',
	cancel_requested: false,
	error: null,
	media_type: 'application/json',
	...over
});

describe('hourlyOutcomes', () => {
	it('buckets finished tasks by hour and outcome', () => {
		const now = Date.parse('2026-12-27T12:30:00Z');
		const buckets = hourlyOutcomes(
			[
				task({ finished_at: '2026-12-27T12:10:00' }),
				task({ state: 'failed', finished_at: '2026-12-27T12:20:00' }),
				task({ state: 'interrupted', finished_at: '2026-12-27T11:59:59' }),
				task({ state: 'running', finished_at: null }),
				task({ finished_at: '2026-12-25T12:00:00' })
			],
			now
		);
		expect(buckets).toHaveLength(24);
		expect(buckets[23]).toMatchObject({ completed: 1, failed: 1, stopped: 0 });
		expect(buckets[23].start.toISOString()).toBe('2026-12-27T12:00:00.000Z');
		expect(buckets[22]).toMatchObject({ completed: 0, failed: 0, stopped: 1 });
		expect(buckets.reduce((n, b) => n + b.completed, 0)).toBe(1);
	});
});

describe('durationsByOperation', () => {
	it('averages completed run times per operation, slowest first', () => {
		const result = durationsByOperation([
			task({}),
			task({ finished_at: '2026-12-27T10:01:30' }),
			task({ endpoint: 'POST /querying/detection', finished_at: '2026-12-27T10:00:02' }),
			task({ state: 'failed' })
		]);
		expect(result).toEqual([
			{ label: 'Constraint mining', mean: 60, count: 2 },
			{ label: 'Pattern detection', mean: 2, count: 1 }
		]);
	});
});
