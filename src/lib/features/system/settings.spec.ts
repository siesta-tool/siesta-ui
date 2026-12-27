import { describe, expect, it } from 'vitest';
import { controlFor, fromDraft, toDraft } from './settings';

describe('controlFor', () => {
	it('reads nullable and bounded types', () => {
		expect(controlFor({ anyOf: [{ type: 'integer' }, { type: 'null' }] })).toEqual({
			kind: 'integer',
			nullable: true,
			min: undefined,
			max: undefined
		});
		expect(controlFor({ type: 'integer', minimum: 1 })).toMatchObject({
			kind: 'integer',
			min: 1,
			nullable: false
		});
		expect(controlFor({ type: 'array', items: { type: 'string' } }).kind).toBe('string-list');
		expect(controlFor({ $ref: '#/$defs/ApiConfig' }).kind).toBe('json');
	});
});

describe('drafts', () => {
	it('round-trips values', () => {
		const int = controlFor({ type: 'integer', minimum: 1 });
		expect(fromDraft(toDraft(16, int), int)).toEqual({ ok: true, value: 16 });
		expect(fromDraft('0', int)).toEqual({ ok: false, error: 'At least 1' });
		expect(fromDraft('', int)).toMatchObject({ ok: false });
		const optional = controlFor({ anyOf: [{ type: 'string' }, { type: 'null' }] });
		expect(fromDraft('', optional)).toEqual({ ok: true, value: null });
		const list = controlFor({ type: 'array', items: { type: 'string' } });
		expect(fromDraft(toDraft(['a', 'b'], list), list)).toEqual({ ok: true, value: ['a', 'b'] });
		const obj = controlFor({ type: 'object' });
		expect(fromDraft(toDraft({ a: 1 }, obj), obj)).toEqual({ ok: true, value: { a: 1 } });
	});
});
