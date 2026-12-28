/**
 * Reading JSON schemas for forms that edit a JSON value directly: the nested request schemas of
 * the contract (src/lib/api/schemas.ts) and the parameter schemas of pipeline operators, which
 * arrive at run time from /pipelines/operators.
 *
 * `describe` turns one property schema into what its control needs: a kind, the choices, the
 * bounds, whether null is allowed, and the default.
 */

export interface JsonSchema {
	$ref?: string;
	$defs?: Record<string, JsonSchema>;
	type?: string | string[];
	anyOf?: JsonSchema[];
	oneOf?: JsonSchema[];
	allOf?: JsonSchema[];
	items?: JsonSchema;
	enum?: unknown[];
	const?: unknown;
	properties?: Record<string, JsonSchema>;
	additionalProperties?: boolean | JsonSchema;
	required?: string[];
	title?: string;
	description?: string;
	default?: unknown;
	minimum?: number;
	maximum?: number;
	exclusiveMinimum?: number;
	exclusiveMaximum?: number;
}

export type ValueKind =
	| 'string'
	| 'number'
	| 'integer'
	| 'boolean'
	| 'enum'
	| 'string-list'
	| 'number-list'
	| 'enum-list'
	| 'list-of-lists'
	| 'object'
	| 'object-list'
	| 'string-map'
	| 'any';

export interface PropertyInfo {
	name: string;
	kind: ValueKind;
	/** The schema of the value, refs resolved and null removed: an object's or an item's schema. */
	schema: JsonSchema;
	label: string;
	description: string;
	required: boolean;
	nullable: boolean;
	default: unknown;
	options: unknown[];
	min?: number;
	max?: number;
}

/** Follow a local ref (`#/$defs/X`, `#/definitions/X`) against the root schema. */
export function resolve(schema: JsonSchema, root: JsonSchema): JsonSchema {
	let s = schema;
	for (let i = 0; i < 16 && s.$ref; i++) {
		const m = /^#\/(\$defs|definitions)\/(.+)$/.exec(s.$ref);
		const target = m
			? (root as Record<string, Record<string, JsonSchema> | undefined>)[m[1]]?.[m[2]]
			: undefined;
		if (!target) break;
		// Keys next to the ref (description, default) take precedence over the target's.
		const { $ref: _ref, ...rest } = s;
		void _ref;
		s = { ...target, ...rest };
	}
	return s;
}

const typesOf = (s: JsonSchema): string[] =>
	Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];

/** The variants of a schema without `null`, and whether null is allowed. */
function variants(schema: JsonSchema, root: JsonSchema): { vs: JsonSchema[]; nullable: boolean } {
	const s = resolve(schema, root);
	const list = (s.anyOf ?? s.oneOf ?? [s]).map((v) => resolve(v, root));
	const nullable = list.some((v) => typesOf(v).includes('null'));
	const vs = list
		.map((v) =>
			typesOf(v).length > 1 ? { ...v, type: typesOf(v).filter((t) => t !== 'null') } : v
		)
		.filter((v) => !(typesOf(v).length === 1 && typesOf(v)[0] === 'null'));
	// Keep the outer description, title and default with a single variant.
	if (vs.length === 1 && list.length > 1) {
		const { anyOf: _a, oneOf: _o, ...outer } = s;
		void _a;
		void _o;
		return { vs: [{ ...vs[0], ...outer }], nullable };
	}
	return { vs, nullable };
}

/** The kind of control that edits a value of this schema. */
export function kindOf(
	schema: JsonSchema,
	root: JsonSchema
): { kind: ValueKind; schema: JsonSchema; nullable: boolean } {
	const { vs, nullable } = variants(schema, root);
	if (vs.length !== 1) return { kind: 'any', schema: resolve(schema, root), nullable };
	const s = vs[0];
	const t = typesOf(s);
	if (s.enum && s.enum.length) return { kind: 'enum', schema: s, nullable };
	if (t.length !== 1) return { kind: 'any', schema: s, nullable };
	switch (t[0]) {
		case 'string':
			return { kind: 'string', schema: s, nullable };
		case 'number':
			return { kind: 'number', schema: s, nullable };
		case 'integer':
			return { kind: 'integer', schema: s, nullable };
		case 'boolean':
			return { kind: 'boolean', schema: s, nullable };
		case 'array': {
			const item = s.items ? kindOf(s.items, root) : null;
			if (!item) return { kind: 'any', schema: s, nullable };
			const items = { ...s, items: item.schema };
			if (item.kind === 'enum') return { kind: 'enum-list', schema: items, nullable };
			if (item.kind === 'string') return { kind: 'string-list', schema: items, nullable };
			if (item.kind === 'number' || item.kind === 'integer')
				return { kind: 'number-list', schema: items, nullable };
			if (item.kind === 'string-list') return { kind: 'list-of-lists', schema: items, nullable };
			if (item.kind === 'object') return { kind: 'object-list', schema: items, nullable };
			return { kind: 'any', schema: s, nullable };
		}
		case 'object': {
			if (s.properties && Object.keys(s.properties).length)
				return { kind: 'object', schema: s, nullable };
			const ap = s.additionalProperties;
			if (ap && typeof ap === 'object' && kindOf(ap, root).kind === 'string')
				return { kind: 'string-map', schema: s, nullable };
			return { kind: 'any', schema: s, nullable };
		}
		default:
			return { kind: 'any', schema: s, nullable };
	}
}

/** "storage_namespace" / "Storage Namespace" -> "Storage namespace". */
export function labelOf(name: string, title?: string): string {
	const t = title || name.replace(/_/g, ' ');
	return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
}

/** The properties of an object schema, described for their controls, in schema order. */
export function properties(schema: JsonSchema, root: JsonSchema): PropertyInfo[] {
	const s = resolve(schema, root);
	const required = new Set(s.required ?? []);
	return Object.entries(s.properties ?? {}).map(([name, raw]) => {
		const outer = resolve(raw, root);
		const { kind, schema: inner, nullable } = kindOf(raw, root);
		const options =
			kind === 'enum' ? (inner.enum ?? []) : kind === 'enum-list' ? (inner.items?.enum ?? []) : [];
		const bounded = kind === 'number-list' ? (inner.items ?? inner) : inner;
		const min = bounded.minimum ?? bounded.exclusiveMinimum;
		const max = bounded.maximum ?? bounded.exclusiveMaximum;
		return {
			name,
			kind,
			schema: inner,
			label: labelOf(name, outer.title ?? inner.title),
			description: (outer.description ?? inner.description ?? '').replace(/``?/g, '').trim(),
			required: required.has(name),
			nullable,
			default: outer.default !== undefined ? outer.default : inner.default,
			options,
			...(min !== undefined ? { min } : {}),
			...(max !== undefined ? { max } : {})
		};
	});
}

/**
 * Parse the text of an untyped value: JSON where it parses (numbers, booleans, null, lists),
 * otherwise the text itself.
 */
export function parseLoose(text: string): unknown {
	const t = text.trim();
	if (t === '') return undefined;
	try {
		return JSON.parse(t) as unknown;
	} catch {
		return text;
	}
}

/** The text of an untyped value, the inverse of parseLoose. */
export function formatLoose(value: unknown): string {
	if (value === undefined) return '';
	if (typeof value === 'string') {
		// A string that would parse as something else is shown quoted.
		return parseLoose(value) === value ? value : JSON.stringify(value);
	}
	return JSON.stringify(value);
}

/** Remove undefined entries and empty objects, recursively. */
export function prune(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(prune);
	if (value && typeof value === 'object') {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			const p = prune(v);
			if (p === undefined) continue;
			if (p && typeof p === 'object' && !Array.isArray(p) && !Object.keys(p).length) continue;
			out[k] = p;
		}
		return out;
	}
	return value;
}
