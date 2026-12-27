/** Editing system settings: a control per setting, from the JSON schema /system/schema gives. */
import { toText } from '#lib/util/text.js';

export type ControlKind =
	'boolean' | 'integer' | 'number' | 'string' | 'enum' | 'string-list' | 'json';
export type Draft = string | boolean;

type JsonSchema = Record<string, unknown>;

export interface Control {
	kind: ControlKind;
	nullable: boolean;
	options?: string[];
	min?: number;
	max?: number;
}

/** The control of a setting's schema. Nullable types are `anyOf: [{type}, {type: null}]`. */
export function controlFor(schema: JsonSchema): Control {
	let s = schema;
	let nullable = false;
	const any = schema.anyOf as JsonSchema[] | undefined;
	if (Array.isArray(any)) {
		const rest = any.filter((x) => x.type !== 'null');
		nullable = rest.length < any.length;
		s = rest.length === 1 ? rest[0] : { anyOf: rest };
	}
	const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
	if (Array.isArray(s.enum)) return { kind: 'enum', nullable, options: s.enum.map(String) };
	switch (s.type) {
		case 'boolean':
			return { kind: 'boolean', nullable };
		case 'integer':
			return { kind: 'integer', nullable, min: num(s.minimum), max: num(s.maximum) };
		case 'number':
			return { kind: 'number', nullable, min: num(s.minimum), max: num(s.maximum) };
		case 'string':
			return { kind: 'string', nullable };
		case 'array':
			if ((s.items as JsonSchema | undefined)?.type === 'string')
				return { kind: 'string-list', nullable };
			return { kind: 'json', nullable };
		default:
			return { kind: 'json', nullable };
	}
}

/** The text (or checked state) a control shows for a value. */
export function toDraft(value: unknown, c: Control): Draft {
	if (c.kind === 'boolean') return value === true;
	if (value === null || value === undefined) return '';
	if (c.kind === 'string-list')
		return Array.isArray(value) ? value.map((v) => toText(v)).join(', ') : toText(value);
	if (c.kind === 'json') return JSON.stringify(value, null, 2);
	return toText(value);
}

export type Parsed = { ok: true; value: unknown } | { ok: false; error: string };

/** The value of a control's draft. */
export function fromDraft(draft: Draft, c: Control): Parsed {
	if (typeof draft === 'boolean') return { ok: true, value: draft };
	const text = draft.trim();
	if (text === '' && c.kind !== 'string') {
		return c.nullable || c.kind === 'string-list'
			? { ok: true, value: c.kind === 'string-list' ? [] : null }
			: { ok: false, error: 'A value is required' };
	}
	switch (c.kind) {
		case 'integer':
		case 'number': {
			const n = Number(text);
			if (!Number.isFinite(n) || (c.kind === 'integer' && !Number.isInteger(n)))
				return {
					ok: false,
					error: c.kind === 'integer' ? 'Enter a whole number' : 'Enter a number'
				};
			if (c.min !== undefined && n < c.min) return { ok: false, error: `At least ${c.min}` };
			if (c.max !== undefined && n > c.max) return { ok: false, error: `At most ${c.max}` };
			return { ok: true, value: n };
		}
		case 'string-list':
			return {
				ok: true,
				value: text
					.split(',')
					.map((s) => s.trim())
					.filter(Boolean)
			};
		case 'json':
			try {
				return { ok: true, value: JSON.parse(text) as unknown };
			} catch {
				return { ok: false, error: 'Not valid JSON' };
			}
		case 'string':
			return { ok: true, value: text === '' && c.nullable ? null : draft };
		default:
			return { ok: true, value: text };
	}
}

export const APPLY_GROUPS = [
	{ apply: 'live', label: 'Live', about: 'Take effect at once.' },
	{
		apply: 'storage',
		label: 'Storage',
		about: 'Recreate the storage manager; running tasks are drained first.'
	},
	{
		apply: 'spark',
		label: 'Spark',
		about: 'Recreate the Spark session; running tasks are drained first.'
	},
	{ apply: 'process', label: 'Process', about: 'Take effect when Siesta is restarted.' }
] as const;
