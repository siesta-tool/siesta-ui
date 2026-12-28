/**
 * Pipeline definitions as the editor handles them, and the rules of the graph.
 *
 * The backend validates every definition (POST /pipelines/validate) and is the authority. The
 * checks here mirror the ones a connection can be refused for at once (port types, fan-in,
 * cycles, bindable parameters), so that the canvas only offers connections that can be valid.
 */
import type { Schema } from '#lib/api/index.js';

export type Operator = Schema<'OperatorDescription'>;
export type OperatorPort = Schema<'OperatorPort'>;
export type OperatorsResponse = Schema<'OperatorsResponse'>;
export type Category = Operator['category'];

export type BindShape = 'list' | 'pairs' | 'value' | 'rows' | 'format' | 'trace_group';
export type FilterOp =
	'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le' | 'in' | 'not_in' | 'contains' | 'is_null' | 'not_null';

export interface RowFilter {
	column: string;
	op?: FilterOp;
	value?: unknown;
}

export interface BindSpec {
	as: BindShape;
	where?: RowFilter[];
	order_by?: string | null;
	descending?: boolean;
	limit?: number | null;
	columns?: string[];
	agg?: 'first' | 'count' | 'sum' | 'avg' | 'min' | 'max';
	path?: string | null;
	template?: string | null;
	separator?: string;
}

export interface EdgeSpec {
	from: string;
	to: string;
	kind?: 'data' | 'after';
	bind?: BindSpec | null;
}

export interface NodeUi {
	x?: number;
	y?: number;
	[key: string]: unknown;
}

export interface NodeSpec {
	id: string;
	operator: string;
	params: Record<string, unknown>;
	label?: string | null;
	on_error?: 'fail_run' | 'continue';
	on_empty_binding?: 'skip' | 'use_default';
	ui?: NodeUi;
}

export interface ScheduleTrigger {
	id: string;
	type: 'schedule';
	cron?: string | null;
	interval_seconds?: number | null;
}
export interface DataTrigger {
	id: string;
	type: 'data';
	log_name: string;
	storage_namespace?: string;
	min_new_events?: number;
	debounce_seconds?: number;
}
export interface PipelineTrigger {
	id: string;
	type: 'pipeline';
	pipeline_id: string;
	on?: ('completed' | 'failed' | 'alerted')[];
}
export type Trigger = ScheduleTrigger | DataTrigger | PipelineTrigger;
export type TriggerType = Trigger['type'];

export interface PipelineSpec {
	name: string;
	description?: string;
	enabled?: boolean;
	concurrency?: 'skip' | 'queue';
	max_parallel?: number;
	triggers: Trigger[];
	nodes: NodeSpec[];
	edges: EdgeSpec[];
	ui?: { triggers?: Record<string, { x: number; y: number }>; [key: string]: unknown };
}

export const SPEC_KEYS = [
	'name',
	'description',
	'enabled',
	'concurrency',
	'max_parallel',
	'triggers',
	'nodes',
	'edges',
	'ui'
] as const;

/** A definition as /pipelines/create accepts it: only the keys of PipelineSpec. */
export function specOf(definition: Record<string, unknown>): PipelineSpec {
	const out: Record<string, unknown> = {};
	for (const k of SPEC_KEYS) if (definition[k] !== undefined) out[k] = definition[k];
	return {
		triggers: [],
		nodes: [],
		edges: [],
		...out,
		name: typeof out.name === 'string' && out.name ? out.name : 'Untitled pipeline'
	};
}

export const PASSTHROUGH = 'passthrough';
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

// ---------------------------------------------------------------------------
// Edges
// ---------------------------------------------------------------------------

export interface Endpoint {
	node: string;
	port?: string;
	param?: string;
}

/** Parse "node", "node.port" or "node.param:field". */
export function parseEndpoint(text: string): Endpoint {
	const dot = text.indexOf('.');
	if (dot < 0) return { node: text };
	const node = text.slice(0, dot);
	const rest = text.slice(dot + 1);
	if (rest.startsWith('param:')) return { node, param: rest.slice('param:'.length) };
	return { node, port: rest };
}

export function formatEndpoint(e: Endpoint): string {
	if (e.param !== undefined) return `${e.node}.param:${e.param}`;
	if (e.port !== undefined) return `${e.node}.${e.port}`;
	return e.node;
}

export type EdgeKind = 'data' | 'binding' | 'after';

export function edgeKind(edge: EdgeSpec): EdgeKind {
	if (edge.kind === 'after') return 'after';
	return parseEndpoint(edge.to).param !== undefined ? 'binding' : 'data';
}

// ---------------------------------------------------------------------------
// The catalog
// ---------------------------------------------------------------------------

export class Catalog {
	readonly operators: Operator[];
	readonly byId: Map<string, Operator>;
	readonly shapesByType: Record<string, string[]>;
	/** JSON schema of a definition: its $defs describe nodes, edges, bindings and triggers. */
	readonly pipelineSchema: Record<string, unknown>;

	constructor(
		response: Pick<OperatorsResponse, 'operators' | 'binding_shapes'> &
			Partial<Pick<OperatorsResponse, 'pipeline_schema'>>
	) {
		this.operators = response.operators;
		this.byId = new Map(response.operators.map((o) => [o.id, o]));
		this.shapesByType = response.binding_shapes;
		this.pipelineSchema = response.pipeline_schema ?? {};
	}

	op(id: string): Operator | undefined {
		return this.byId.get(id);
	}

	input(opId: string, port: string): OperatorPort | undefined {
		return this.op(opId)?.inputs.find((p) => p.name === port);
	}

	output(opId: string, port: string): OperatorPort | undefined {
		return this.op(opId)?.outputs.find((p) => p.name === port);
	}
}

export function nodeById(spec: PipelineSpec, id: string): NodeSpec | undefined {
	return spec.nodes.find((n) => n.id === id);
}

/**
 * The type an output produces. A passthrough output (a condition's `pass`) has the type of what
 * reaches the node's input; null while that is unknown.
 */
export function outputType(
	catalog: Catalog,
	spec: PipelineSpec,
	nodeId: string,
	port: string,
	depth = 0
): string | null {
	const node = nodeById(spec, nodeId);
	const out = node ? catalog.output(node.operator, port) : undefined;
	if (!out) return null;
	const type = out.types[0] ?? null;
	if (type !== PASSTHROUGH) return type;
	if (depth > spec.nodes.length) return null;
	const incoming = spec.edges.find(
		(e) => edgeKind(e) === 'data' && parseEndpoint(e.to).node === nodeId
	);
	if (!incoming) return null;
	const src = parseEndpoint(incoming.from);
	return src.port ? outputType(catalog, spec, src.node, src.port, depth + 1) : null;
}

/** Whether `to` can be reached from `from` over the edges (of any kind). */
export function reaches(spec: PipelineSpec, from: string, to: string): boolean {
	const next = new Map<string, string[]>();
	for (const e of spec.edges) {
		const a = parseEndpoint(e.from).node;
		const b = parseEndpoint(e.to).node;
		next.set(a, [...(next.get(a) ?? []), b]);
	}
	const seen = new Set<string>();
	const stack = [from];
	while (stack.length) {
		const n = stack.pop()!;
		if (n === to) return true;
		if (seen.has(n)) continue;
		seen.add(n);
		stack.push(...(next.get(n) ?? []));
	}
	return false;
}

export type Check = { ok: true; replaces?: number } | { ok: false; reason: string };

/** Whether an edge from a node to another would close a cycle. */
export function wouldCycle(spec: PipelineSpec, from: string, to: string): boolean {
	return from === to || reaches(spec, to, from);
}

/** Whether an output can feed an input. `replaces` names the edge a single input already has. */
export function canConnect(
	catalog: Catalog,
	spec: PipelineSpec,
	from: { node: string; port: string },
	to: { node: string; port: string }
): Check {
	if (from.node === to.node) return { ok: false, reason: 'A node cannot feed itself' };
	const target = nodeById(spec, to.node);
	const input = target ? catalog.input(target.operator, to.port) : undefined;
	if (!input) return { ok: false, reason: `No input '${to.port}'` };
	const type = outputType(catalog, spec, from.node, from.port);
	if (type === null)
		return { ok: false, reason: "Connect the condition's input first: its type is passed through" };
	if (!input.types.includes(type))
		return {
			ok: false,
			reason: `Produces ${type}; '${to.port}' accepts ${input.types.join(', ')}`
		};
	const fromText = `${from.node}.${from.port}`;
	const toText = `${to.node}.${to.port}`;
	if (spec.edges.some((e) => e.from === fromText && e.to === toText))
		return { ok: false, reason: 'Already connected' };
	if (wouldCycle(spec, from.node, to.node)) return { ok: false, reason: 'That would make a cycle' };
	if (!input.multiple) {
		const i = spec.edges.findIndex((e) => edgeKind(e) === 'data' && e.to === toText);
		if (i >= 0) return { ok: true, replaces: i };
	}
	return { ok: true };
}

export interface BindOption {
	param: string;
	shapes: BindShape[];
	/** The edge that binds the parameter already, if any. */
	existing?: number;
}

/** The parameters of a node that an output can set, with the shapes that fit both. */
export function bindOptions(
	catalog: Catalog,
	spec: PipelineSpec,
	from: { node: string; port: string },
	toNode: string
): BindOption[] {
	if (from.node === toNode) return [];
	const target = nodeById(spec, toNode);
	const op = target ? catalog.op(target.operator) : undefined;
	const type = outputType(catalog, spec, from.node, from.port);
	if (!op || !type || type === PASSTHROUGH) return [];
	const producible = catalog.shapesByType[type] ?? [];
	if (wouldCycle(spec, from.node, toNode)) return [];
	return Object.entries(op.bindable)
		.map(([param, shapes]) => {
			const existing = spec.edges.findIndex((e) => e.to === `${toNode}.param:${param}`);
			return {
				param,
				shapes: shapes.filter((s) => producible.includes(s)) as BindShape[],
				...(existing >= 0 ? { existing } : {})
			};
		})
		.filter((o) => o.shapes.length);
}

/** A binding to start from: the first shape, and for pairs the two obvious columns. */
export function defaultBind(columns: string[], shape: BindShape): BindSpec {
	const bind: BindSpec = { as: shape };
	if (shape === 'pairs') {
		const pair =
			columns.includes('source') && columns.includes('target')
				? ['source', 'target']
				: columns.slice(0, 2);
		bind.columns = pair;
	} else if ((shape === 'list' || shape === 'format') && columns.length) {
		bind.columns = [columns.includes('source') ? 'source' : columns[0]];
	}
	return bind;
}

/** The parameters of a node that bindings set: param -> edge index. */
export function boundParams(spec: PipelineSpec, nodeId: string): Record<string, number> {
	const out: Record<string, number> = {};
	spec.edges.forEach((e, i) => {
		const t = parseEndpoint(e.to);
		if (t.node === nodeId && t.param !== undefined) out[t.param] = i;
	});
	return out;
}

// ---------------------------------------------------------------------------
// Editing
// ---------------------------------------------------------------------------

/** "analyser.bottlenecks" -> "bottlenecks", "source.log" -> "log". */
export function baseId(operator: string): string {
	const tail = operator.split('.').pop() ?? 'node';
	return tail.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 56) || 'node';
}

/** `base`, or `base_2`, `base_3`, ... whichever is free. */
export function uniqueId(base: string, taken: Iterable<string>): string {
	const used = new Set(taken);
	if (!used.has(base)) return base;
	for (let i = 2; ; i++) if (!used.has(`${base}_${i}`)) return `${base}_${i}`;
}

/** Rename a node and the edges that refer to it. */
export function renameNode(spec: PipelineSpec, from: string, to: string): void {
	const node = nodeById(spec, from);
	if (!node) return;
	node.id = to;
	const swap = (text: string) => {
		const e = parseEndpoint(text);
		return e.node === from ? formatEndpoint({ ...e, node: to }) : text;
	};
	for (const edge of spec.edges) {
		edge.from = swap(edge.from);
		edge.to = swap(edge.to);
	}
}

/** Remove a node and every edge at it. */
export function removeNode(spec: PipelineSpec, id: string): void {
	spec.nodes = spec.nodes.filter((n) => n.id !== id);
	spec.edges = spec.edges.filter(
		(e) => parseEndpoint(e.from).node !== id && parseEndpoint(e.to).node !== id
	);
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

/** Stage of each node: one after its latest predecessor (cycles are cut). */
export function stages(spec: PipelineSpec): Map<string, number> {
	const ids = spec.nodes.map((n) => n.id);
	const preds = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
	for (const e of spec.edges) {
		const a = parseEndpoint(e.from).node;
		const b = parseEndpoint(e.to).node;
		if (preds.has(a) && preds.has(b) && a !== b) preds.get(b)!.add(a);
	}
	const stage = new Map<string, number>();
	const visiting = new Set<string>();
	const visit = (id: string): number => {
		const known = stage.get(id);
		if (known !== undefined) return known;
		if (visiting.has(id)) return 0;
		visiting.add(id);
		let s = 0;
		for (const p of preds.get(id) ?? []) s = Math.max(s, visit(p) + 1);
		visiting.delete(id);
		stage.set(id, s);
		return s;
	};
	ids.forEach(visit);
	return stage;
}
