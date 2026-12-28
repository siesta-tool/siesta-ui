/**
 * Pins the Siesta API contract and generates the UI's types from it.
 *
 *   npm run api:sync [-- <path|url>] [--allow-major]   copy the contract, then generate
 *   npm run api:gen                                     generate from the pinned copy only
 *
 * The source defaults to ../siesta/openapi.json (a sibling checkout of the backend). It can
 * also be another file, a raw URL at a release tag, or a running backend's /openapi.json.
 *
 * The contract is copied byte for byte to api/openapi.json, so it can be diffed against the
 * backend's. A change of the major version is refused without --allow-major: it means the UI
 * will stop accepting backends of the previous major version.
 *
 * Generated (committed, do not edit):
 *   src/lib/api/schema.d.ts   openapi-typescript output: paths, operations, components
 *   src/lib/api/meta.ts       API_VERSION and the operations that run as tasks
 *   src/lib/api/forms.ts      the fields of each task's JSON request, for generated forms
 *   src/lib/api/schemas.ts    the JSON schema of each task request with nested objects, with
 *                             the schemas it refers to under $defs, for nested forms
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import openapiTS, { astToString } from 'openapi-typescript';

const root = path.resolve(import.meta.dirname, '..');
const pinned = path.join(root, 'api/openapi.json');
const schemaOut = path.join(root, 'src/lib/api/schema.d.ts');
const metaOut = path.join(root, 'src/lib/api/meta.ts');
const formsOut = path.join(root, 'src/lib/api/forms.ts');
const schemasOut = path.join(root, 'src/lib/api/schemas.ts');
const defaultSource = path.resolve(root, '../siesta/openapi.json');

type Spec = {
	openapi: string;
	info: { title: string; version: string };
	paths: Record<string, Record<string, Operation>>;
	components?: { schemas?: Record<string, JsonSchema> };
};

type JsonSchema = {
	$ref?: string;
	type?: string;
	anyOf?: JsonSchema[];
	items?: JsonSchema;
	enum?: unknown[];
	properties?: Record<string, JsonSchema>;
	required?: string[];
	title?: string;
	description?: string;
	default?: unknown;
	minimum?: number;
	maximum?: number;
};

type SchemaRef = { $ref?: string; anyOf?: SchemaRef[]; oneOf?: SchemaRef[] };
type Operation = {
	operationId?: string;
	parameters?: { name: string; in: string }[];
	requestBody?: { content?: Record<string, { schema?: JsonSchema }> };
	responses?: Record<string, { content?: Record<string, { schema?: SchemaRef }> }>;
};
type TaskOperation = { method: string; path: string; media: string[]; success: string[] };

const HTTP_METHODS = new Set(['get', 'put', 'post', 'delete', 'patch']);

function major(version: string): number {
	const m = /^(\d+)\./.exec(version);
	if (!m) throw new Error(`Not a semantic version: ${version}`);
	return Number(m[1]);
}

async function readSource(source: string): Promise<string> {
	if (/^https?:\/\//.test(source)) {
		const res = await fetch(source);
		if (!res.ok) throw new Error(`GET ${source}: HTTP ${res.status}`);
		return res.text();
	}
	return readFile(path.resolve(source), 'utf8');
}

function parseSpec(text: string, origin: string): Spec {
	const spec = JSON.parse(text) as Partial<Spec>;
	if (!spec.openapi || !spec.info?.version || !spec.paths) {
		throw new Error(`${origin} is not an OpenAPI document with info.version`);
	}
	return spec as Spec;
}

const ERROR_REF = '#/components/schemas/ErrorResponse';

/** The schemas of a successful JSON result: the 200 JSON schema without its ErrorResponse. */
function successSchemas(op: Operation): string[] {
	const schema = op.responses?.['200']?.content?.['application/json']?.schema;
	if (!schema) return [];
	const refs = schema.anyOf ?? schema.oneOf ?? [schema];
	return refs
		.map((r) => r.$ref)
		.filter((r): r is string => !!r && r !== ERROR_REF)
		.map((r) => r.replace('#/components/schemas/', ''));
}

/** Operations that run as tasks: those that accept the `Prefer: respond-async` header. */
function taskOperations(spec: Spec): [string, TaskOperation][] {
	const ops: [string, TaskOperation][] = [];
	for (const [p, methods] of Object.entries(spec.paths)) {
		for (const [method, op] of Object.entries(methods)) {
			if (!HTTP_METHODS.has(method) || !op.operationId) continue;
			if (op.parameters?.some((x) => x.in === 'header' && x.name.toLowerCase() === 'prefer')) {
				const media = Object.keys(op.responses?.['200']?.content ?? {});
				ops.push([
					op.operationId,
					{ method: method.toUpperCase(), path: p, media, success: successSchemas(op) }
				]);
			}
		}
	}
	return ops.sort(([a], [b]) => a.localeCompare(b));
}

/** How a request field is edited in a generated form. */
type FieldKind =
	| 'string'
	| 'number'
	| 'integer'
	| 'boolean'
	| 'enum'
	| 'string-list'
	| 'integer-list'
	| 'enum-list'
	| 'string-or-list'
	| 'list-of-lists'
	| 'int-or-string'
	| 'json';

interface FieldSpec {
	name: string;
	kind: FieldKind;
	title: string;
	description?: string;
	default?: unknown;
	nullable: boolean;
	required: boolean;
	options?: unknown[];
	min?: number;
	max?: number;
}

function fieldSpec(name: string, schema: JsonSchema, required: boolean): FieldSpec {
	const variants = schema.anyOf ?? [schema];
	const nullable = variants.some((v) => v.type === 'null');
	const vs = variants.filter((v) => v.type !== 'null');
	const types = vs.map((v) =>
		v.type === 'array' ? `array<${v.items?.type ?? '?'}>` : (v.type ?? 'ref')
	);
	const one = vs.length === 1 ? vs[0] : null;
	let kind: FieldKind = 'json';
	let options: unknown[] | undefined;
	if (one?.enum) {
		kind = 'enum';
		options = one.enum;
	} else if (one?.type === 'array' && one.items?.enum) {
		kind = 'enum-list';
		options = one.items.enum;
	} else if (one) {
		kind =
			(
				{
					string: 'string',
					number: 'number',
					integer: 'integer',
					boolean: 'boolean',
					'array<string>': 'string-list',
					'array<integer>': 'integer-list',
					'array<array>': 'list-of-lists'
				} as Record<string, FieldKind>
			)[types[0]] ?? 'json';
	} else if (types.includes('string') && types.includes('array<string>')) {
		kind = 'string-or-list';
	} else if (types.join() === 'integer,string') {
		kind = 'int-or-string';
	}
	const bounds = vs.find((v) => v.minimum !== undefined || v.maximum !== undefined);
	return {
		name,
		kind,
		title: schema.title ?? name,
		...(schema.description ? { description: schema.description } : {}),
		...(schema.default !== undefined ? { default: schema.default } : {}),
		nullable,
		required,
		...(options ? { options } : {}),
		...(bounds?.minimum !== undefined ? { min: bounds.minimum } : {}),
		...(bounds?.maximum !== undefined ? { max: bounds.maximum } : {})
	};
}

/** The fields of the JSON request body of each task operation. */
function requestFields(spec: Spec, ops: [string, TaskOperation][]): [string, FieldSpec[]][] {
	const schemas = spec.components?.schemas ?? {};
	const out: [string, FieldSpec[]][] = [];
	for (const [id, o] of ops) {
		const op = spec.paths[o.path][o.method.toLowerCase()];
		const ref = op.requestBody?.content?.['application/json']?.schema?.$ref;
		const body = ref ? schemas[ref.replace('#/components/schemas/', '')] : undefined;
		if (!body?.properties) continue;
		const required = new Set(body.required ?? []);
		out.push([
			id,
			Object.entries(body.properties).map(([n, s]) => fieldSpec(n, s, required.has(n)))
		]);
	}
	return out;
}

const COMPONENT_REF = '#/components/schemas/';

/** The names of the component schemas a schema refers to, directly or through others. */
function referencedSchemas(
	schema: unknown,
	all: Record<string, JsonSchema>,
	found = new Set<string>()
) {
	if (Array.isArray(schema)) {
		for (const s of schema) referencedSchemas(s, all, found);
	} else if (schema && typeof schema === 'object') {
		for (const [k, v] of Object.entries(schema)) {
			if (k === '$ref' && typeof v === 'string' && v.startsWith(COMPONENT_REF)) {
				const name = v.slice(COMPONENT_REF.length);
				if (!found.has(name) && all[name]) {
					found.add(name);
					referencedSchemas(all[name], all, found);
				}
			} else referencedSchemas(v, all, found);
		}
	}
	return found;
}

/**
 * The request schema of each task operation whose JSON body has nested objects, self-contained:
 * the schemas it refers to are under `$defs`, and refs point there.
 */
function requestSchemas(spec: Spec, ops: [string, TaskOperation][]): [string, unknown][] {
	const schemas = spec.components?.schemas ?? {};
	const out: [string, unknown][] = [];
	for (const [id, o] of ops) {
		const op = spec.paths[o.path][o.method.toLowerCase()];
		const ref = op.requestBody?.content?.['application/json']?.schema?.$ref;
		const name = ref?.replace(COMPONENT_REF, '');
		const body = name ? schemas[name] : undefined;
		if (!body) continue;
		const nested = referencedSchemas(body, schemas);
		if (!nested.size) continue;
		const defs = Object.fromEntries([...nested].sort().map((n) => [n, schemas[n]]));
		const text = JSON.stringify({ ...body, $defs: defs }).replaceAll(
			`"$ref":"${COMPONENT_REF}`,
			'"$ref":"#/$defs/'
		);
		out.push([id, JSON.parse(text)]);
	}
	return out;
}

async function generate(spec: Spec): Promise<void> {
	const header = '// Generated by scripts/sync-api.ts from api/openapi.json. Do not edit.\n\n';

	// Fields with a default are optional: the server fills them in when a request leaves them out.
	const ast = await openapiTS(new URL(`file://${pinned}`), { defaultNonNullable: false });
	await writeFile(schemaOut, header + astToString(ast));

	const ops = taskOperations(spec);
	const q = (x: string) => `'${x}'`;
	const meta =
		header +
		`import type { components } from './schema';\n\n` +
		`/** Version of the API contract this UI was built against. */\n` +
		`export const API_VERSION = ${q(spec.info.version)};\n\n` +
		`/** Operations that run as tasks (they accept \`Prefer: respond-async\`), with the media types of their result. */\n` +
		`export const TASK_OPERATIONS = {\n` +
		ops
			.map(
				([id, o]) =>
					`\t${id}: { method: ${q(o.method)}, path: ${q(o.path)}, media: [${o.media.map(q).join(', ')}] },`
			)
			.join('\n') +
		`\n} as const;\n\n` +
		`export type TaskOperationId = keyof typeof TASK_OPERATIONS;\n\n` +
		`/** The JSON body of a successful task result; never for operations that only return files. */\n` +
		`export interface TaskSuccess {\n` +
		ops
			.map(
				([id, o]) =>
					`\t${id}: ${o.success.length ? o.success.map((n) => `components['schemas']['${n}']`).join(' | ') : 'never'};`
			)
			.join('\n') +
		`\n}\n`;
	await writeFile(metaOut, meta);

	const fields = requestFields(spec, ops);
	const forms =
		header +
		`import type { TaskOperationId } from './meta';\n\n` +
		`export type FieldKind =\n${[...new Set(['string', 'number', 'integer', 'boolean', 'enum', 'string-list', 'integer-list', 'enum-list', 'string-or-list', 'list-of-lists', 'int-or-string', 'json'])].map((k) => `\t| '${k}'`).join('\n')};\n\n` +
		`/** A field of a task's JSON request, as the contract describes it. */\n` +
		`export interface FieldSpec {\n\tname: string;\n\tkind: FieldKind;\n\ttitle: string;\n\tdescription?: string;\n\tdefault?: unknown;\n\tnullable: boolean;\n\trequired: boolean;\n\toptions?: unknown[];\n\tmin?: number;\n\tmax?: number;\n}\n\n` +
		`/** The fields of the JSON request of each task operation that takes one. */\n` +
		`export const REQUEST_FIELDS: Partial<Record<TaskOperationId, FieldSpec[]>> = ${JSON.stringify(Object.fromEntries(fields), null, '\t')};\n`;
	await writeFile(formsOut, forms);

	const nested = requestSchemas(spec, ops);
	const schemasTs =
		header +
		`import type { TaskOperationId } from './meta';\n\n` +
		`/** The JSON schema of each task request with nested objects; refs point into its $defs. */\n` +
		`export const REQUEST_SCHEMAS: Partial<Record<TaskOperationId, Record<string, unknown>>> = ${JSON.stringify(Object.fromEntries(nested), null, '\t')};\n`;
	await writeFile(schemasOut, schemasTs);

	console.log(`Generated types for API ${spec.info.version}: ${ops.length} task operations.`);
}

async function main(): Promise<void> {
	const args = process.argv.slice(2);
	const genOnly = args.includes('--gen-only');
	const allowMajor = args.includes('--allow-major');
	const source = args.find((a) => !a.startsWith('--')) ?? defaultSource;

	if (!genOnly) {
		const text = await readSource(source);
		const incoming = parseSpec(text, source);
		const current = existsSync(pinned) ? parseSpec(await readFile(pinned, 'utf8'), pinned) : null;

		if (current) {
			const from = current.info.version;
			const to = incoming.info.version;
			if (major(from) !== major(to) && !allowMajor) {
				throw new Error(
					`The contract's major version changes (${from} -> ${to}). The UI will then refuse ` +
						`backends of major ${major(from)}. Re-run with --allow-major to accept it.`
				);
			}
			console.log(from === to ? `Contract unchanged at ${to}.` : `Contract ${from} -> ${to}.`);
		} else {
			console.log(`Pinned contract ${incoming.info.version}.`);
		}
		await writeFile(pinned, text);
	}

	await generate(parseSpec(await readFile(pinned, 'utf8'), pinned));
}

main().catch((err: unknown) => {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
});
