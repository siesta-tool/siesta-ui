import { describe, expect, it } from 'vitest';
import { appendActivity, summarizePair } from './stats';

describe('summarizePair', () => {
	it('derives mean and std from the stored sums', () => {
		// durations 2, 4, 6: mean 4, population std sqrt(8/3)
		const s = summarizePair({
			source: 'a',
			target: 'b',
			total_duration: 12,
			total_completions: 3,
			min_duration: 2,
			max_duration: 6,
			sum_squared_duration: 56
		});
		expect(s.mean).toBe(4);
		expect(s.std).toBeCloseTo(Math.sqrt(8 / 3));
	});
	it('has no mean without completions', () => {
		const s = summarizePair({
			source: 'a',
			target: 'b',
			total_duration: 0,
			total_completions: 0,
			min_duration: 0,
			max_duration: 0,
			sum_squared_duration: 0
		});
		expect(s.mean).toBeNull();
		expect(s.std).toBeNull();
	});
});

describe('appendActivity', () => {
	it('appends with a space', () => {
		expect(appendActivity('', 'paid')).toBe('paid');
		expect(appendActivity('placed ', 'paid')).toBe('placed paid');
		expect(appendActivity('a', 'Check ticket')).toBe('a "Check ticket"');
		expect(appendActivity('a', 'say "hi"')).toBe('a "say \\"hi\\""');
		expect(appendActivity('a', 'x-ray')).toBe('a "x-ray"');
	});
});
