import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from './csv';

describe('parseCsv', () => {
	it('parses quoted fields, escaped quotes and CRLF', () => {
		const csv = 'rule,source,support\r\n"response","a, b",0.5\r\nexistence,"say ""hi""",1\r\n';
		expect(parseCsv(csv)).toEqual({
			columns: ['rule', 'source', 'support'],
			rows: [
				{ rule: 'response', source: 'a, b', support: '0.5' },
				{ rule: 'existence', source: 'say "hi"', support: '1' }
			],
			truncated: false
		});
	});

	it('stops after maxRows', () => {
		const result = parseCsv('a\n1\n2\n3\n', 2);
		expect(result.rows).toEqual([{ a: '1' }, { a: '2' }]);
		expect(result.truncated).toBe(true);
	});
});

describe('toCsv', () => {
	it('quotes what needs quoting and round-trips through parseCsv', () => {
		const rows = [
			{ a: 'x', b: 'has, comma' },
			{ a: 'say "hi"', b: null }
		];
		const text = toCsv(rows);
		expect(text).toBe('a,b\r\nx,"has, comma"\r\n"say ""hi""",\r\n');
		expect(parseCsv(text).rows).toEqual([
			{ a: 'x', b: 'has, comma' },
			{ a: 'say "hi"', b: '' }
		]);
	});
});
