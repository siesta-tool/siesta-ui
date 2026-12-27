import { describe, expect, it } from 'vitest';
import type { FieldSpec } from '#lib/api/forms.js';
import { buildBody, parseRaw, rawValues, toRaw } from './values';

const f = (name: string, kind: FieldSpec['kind'], extra: Partial<FieldSpec> = {}): FieldSpec => ({
	name,
	kind,
	title: name,
	nullable: true,
	required: false,
	...extra
});

describe('parseRaw', () => {
	it('parses each kind', () => {
		expect(parseRaw(f('a', 'number'), '0.5')).toEqual({ ok: true, value: 0.5, set: true });
		expect(parseRaw(f('a', 'integer'), '2.5')).toMatchObject({ ok: false });
		expect(parseRaw(f('a', 'number', { min: 0, max: 1 }), '2')).toEqual({
			ok: false,
			error: 'At most 1'
		});
		expect(parseRaw(f('a', 'string-list'), 'a, b,,c')).toMatchObject({ value: ['a', 'b', 'c'] });
		expect(parseRaw(f('a', 'string-or-list'), 'region')).toMatchObject({ value: 'region' });
		expect(parseRaw(f('a', 'string-or-list'), 'region, channel')).toMatchObject({
			value: ['region', 'channel']
		});
		expect(parseRaw(f('a', 'string-or-list'), '{"region": "eu"}')).toMatchObject({
			value: { region: 'eu' }
		});
		expect(parseRaw(f('a', 'list-of-lists'), 'fail, error; rejected')).toMatchObject({
			value: [['fail', 'error'], ['rejected']]
		});
		expect(parseRaw(f('a', 'int-or-string'), '12')).toMatchObject({ value: 12 });
		expect(parseRaw(f('a', 'int-or-string'), 'auto')).toMatchObject({ value: 'auto' });
		expect(parseRaw(f('a', 'json'), '{oops')).toEqual({ ok: false, error: 'Not valid JSON' });
		expect(parseRaw(f('a', 'string'), '  ')).toEqual({ ok: true, value: undefined, set: false });
	});
});

describe('buildBody', () => {
	const specs = [
		f('log_name', 'string', { default: 'example_log' }),
		f('top_k', 'integer'),
		f('filter_out', 'boolean', { default: false }),
		f('max_pattern_length', 'int-or-string', { default: 8 }),
		f('categories', 'enum-list', { default: ['*'], options: ['ordered', '*'] })
	];

	it('sends only changed values, plus the fixed ones', () => {
		const raw = rawValues(specs);
		raw.top_k = '5';
		raw.max_pattern_length = '8';
		expect(buildBody(specs, raw, { log_name: 'orders' })).toEqual({
			ok: true,
			body: { log_name: 'orders', top_k: 5 }
		});
		raw.filter_out = true;
		raw.categories = ['ordered'];
		expect(buildBody(specs, raw)).toMatchObject({
			body: { top_k: 5, filter_out: true, categories: ['ordered'] }
		});
	});

	it('reports parse errors by field', () => {
		const raw = rawValues(specs);
		raw.top_k = 'many';
		expect(buildBody(specs, raw)).toEqual({ ok: false, errors: { top_k: 'Enter a number' } });
	});
});

describe('toRaw', () => {
	it('round-trips request values into form text', () => {
		const groups = f('g', 'list-of-lists');
		expect(toRaw(groups, [['fail', 'error'], ['rejected']])).toBe('fail, error; rejected');
		expect(parseRaw(groups, toRaw(groups, [['a', 'b']]))).toMatchObject({
			value: [['a', 'b']]
		});
		expect(toRaw(f('k', 'string-or-list'), ['a', 'b'])).toBe('a, b');
		expect(toRaw(f('b', 'boolean'), true)).toBe(true);
	});
});
