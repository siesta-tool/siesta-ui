/**
 * Form values of generated request forms, and the requests built from them.
 *
 * A field's raw value is what its control holds: a boolean for toggles, a string array for
 * multi-selects, text for everything else ('' meaning "not set"). Only the fields the user set
 * to something other than the contract's default are sent, so the server's own defaults
 * (including module_defaults in the system configuration) apply to the rest.
 */
import type { FieldSpec } from '#lib/api/forms.js';
import { toText } from '#lib/util/text.js';

export type RawValue = string | boolean | string[];
export type RawValues = Record<string, RawValue>;

export type Parsed = { ok: true; value: unknown; set: boolean } | { ok: false; error: string };

const splitList = (text: string) =>
	text
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);

/** The raw value a field starts with. */
export function initialRaw(spec: FieldSpec): RawValue {
	if (spec.kind === 'boolean') return spec.default === true;
	if (spec.kind === 'enum-list') return Array.isArray(spec.default) ? spec.default.map(String) : [];
	if (spec.kind === 'enum') return spec.default === undefined ? '' : toText(spec.default);
	return '';
}

/** The text of a request value, for prefilling a form (e.g. from a task's parameters). */
export function toRaw(spec: FieldSpec, value: unknown): RawValue {
	if (value === null || value === undefined) return initialRaw(spec);
	switch (spec.kind) {
		case 'boolean':
			return value === true;
		case 'enum-list':
			return Array.isArray(value) ? value.map((v) => toText(v)) : [toText(value)];
		case 'string-list':
		case 'integer-list':
			return Array.isArray(value) ? value.map(String).join(', ') : toText(value);
		case 'string-or-list':
			if (Array.isArray(value)) return value.map(String).join(', ');
			return typeof value === 'object' ? JSON.stringify(value) : toText(value);
		case 'list-of-lists':
			return Array.isArray(value)
				? value.map((g) => (Array.isArray(g) ? g.map(String).join(', ') : toText(g))).join('; ')
				: toText(value);
		case 'json':
			return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
		default:
			return toText(value);
	}
}

function number(spec: FieldSpec, text: string): Parsed {
	const n = Number(text);
	if (!Number.isFinite(n)) return { ok: false, error: 'Enter a number' };
	if (spec.kind === 'integer' && !Number.isInteger(n))
		return { ok: false, error: 'Enter a whole number' };
	if (spec.min !== undefined && n < spec.min) return { ok: false, error: `At least ${spec.min}` };
	if (spec.max !== undefined && n > spec.max) return { ok: false, error: `At most ${spec.max}` };
	return { ok: true, value: n, set: true };
}

/** Parse a raw value into the request value. `set: false` means "leave it out". */
export function parseRaw(spec: FieldSpec, raw: RawValue): Parsed {
	if (typeof raw === 'boolean') return { ok: true, value: raw, set: true };
	if (Array.isArray(raw)) return { ok: true, value: raw, set: true };
	const text = raw.trim();
	if (text === '') return { ok: true, value: undefined, set: false };
	switch (spec.kind) {
		case 'number':
		case 'integer':
			return number(spec, text);
		case 'string-list':
			return { ok: true, value: splitList(text), set: true };
		case 'integer-list': {
			const items = splitList(text).map(Number);
			if (items.some((n) => !Number.isInteger(n)))
				return { ok: false, error: 'Whole numbers, separated by commas' };
			return { ok: true, value: items, set: true };
		}
		case 'string-or-list': {
			if (/^[[{]/.test(text)) return json(text);
			const items = splitList(text);
			return { ok: true, value: items.length === 1 ? items[0] : items, set: true };
		}
		case 'list-of-lists':
			return {
				ok: true,
				value: text
					.split(';')
					.map(splitList)
					.filter((g) => g.length),
				set: true
			};
		case 'int-or-string':
			return { ok: true, value: /^\d+$/.test(text) ? Number(text) : text, set: true };
		case 'json':
			return json(text);
		default:
			return { ok: true, value: text, set: true };
	}
}

function json(text: string): Parsed {
	try {
		return { ok: true, value: JSON.parse(text) as unknown, set: true };
	} catch {
		return { ok: false, error: 'Not valid JSON' };
	}
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The request body for the given fields: the parsed values that differ from the defaults, plus
 * `fixed` values that are always sent (e.g. log_name). Returns the errors instead if any field
 * does not parse.
 */
export function buildBody(
	specs: FieldSpec[],
	raw: RawValues,
	fixed: Record<string, unknown> = {}
): { ok: true; body: Record<string, unknown> } | { ok: false; errors: Record<string, string> } {
	const body: Record<string, unknown> = {};
	const errors: Record<string, string> = {};
	for (const spec of specs) {
		if (spec.name in fixed || !(spec.name in raw)) continue;
		const p = parseRaw(spec, raw[spec.name]);
		if (!p.ok) errors[spec.name] = p.error;
		else if (p.set && !same(p.value, spec.default)) body[spec.name] = p.value;
	}
	if (Object.keys(errors).length) return { ok: false, errors };
	return { ok: true, body: { ...fixed, ...body } };
}

/** Raw values for the given fields, prefilled from request values where given. */
export function rawValues(specs: FieldSpec[], from: Record<string, unknown> = {}): RawValues {
	return Object.fromEntries(
		specs.map((s) => [s.name, s.name in from ? toRaw(s, from[s.name]) : initialRaw(s)])
	);
}

/** "Support Threshold" -> "Support threshold". */
export function fieldLabel(spec: FieldSpec): string {
	const t = spec.title || spec.name.replace(/_/g, ' ');
	return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}
