import { describe, expect, it } from 'vitest';
import { formatDateTime, formatNumber, formatTime, formatValue, relativeTime } from './format';

// The formats are fixed to English, whatever language the browser (or this test runner) uses.
describe('format', () => {
	it('writes dates in English', () => {
		const d = new Date(2026, 11, 27, 19, 5);
		expect(formatDateTime(d)).toBe('Dec 27, 2026, 7:05 PM');
		expect(formatTime(d)).toBe('07:05 PM');
		expect(relativeTime(Date.now() / 1000 - 3 * 3600)).toBe('3 hr. ago');
	});

	it('writes numbers in English', () => {
		expect(formatNumber(1234567.5)).toBe('1,234,567.5');
		expect(formatNumber(123456, { compact: true })).toBe('123.5K');
		expect(formatValue(1234)).toBe('1,234');
		expect(formatValue(0.123456)).toBe('0.1235');
	});
});
