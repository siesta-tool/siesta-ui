import { toText } from '#lib/util/text.js';
/**
 * The state of the pipeline editor: the definition being edited, the selection, undo and redo,
 * the validation by the backend, and every change the canvas and the inspector make.
 *
 * Changes mutate `spec` in place (it is deep state). Each change that should be undoable first
 * calls `checkpoint`, which records the definition as it was.
 */
import {
	pipelinesApi,
	type PipelineResponse,
	type ValidationIssue,
	type ValidationResult
} from './api';
import { autoLayout, layoutTriggers, sizeOf, snap } from './geometry';
import {
	baseId,
	canConnect,
	defaultBind,
	edgeKind,
	nodeById,
	parseEndpoint,
	removeNode,
	renameNode,
	uniqueId,
	wouldCycle,
	ID_PATTERN,
	type BindShape,
	type BindSpec,
	type Catalog,
	type Check,
	type EdgeSpec,
	type NodeSpec,
	type PipelineSpec,
	type Trigger,
	type TriggerType
} from './model';

export type Selection =
	| { kind: 'node'; id: string }
	| { kind: 'edge'; index: number }
	| { kind: 'trigger'; id: string }
	| null;

export interface Issues {
	errors: ValidationIssue[];
	warnings: ValidationIssue[];
}

const HISTORY = 100;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class PipelineEditor {
	readonly catalog: Catalog;
	spec = $state<PipelineSpec>({ name: '', triggers: [], nodes: [], edges: [] });
	/** The stored pipeline's id and version; null for a new one. */
	id = $state<string | null>(null);
	version = $state<number | null>(null);
	selection = $state<Selection>(null);
	viewport = $state({ x: 0, y: 0, k: 1 });

	validation = $state.raw<ValidationResult | null>(null);
	validating = $state(false);
	validationError = $state<string | null>(null);
	#validatedJson = $state('');
	#saved = $state('');

	json = $derived(JSON.stringify(this.spec));
	dirty = $derived(this.json !== this.#saved);
	/** Whether the validation is of the definition as it is now. */
	fresh = $derived(this.#validatedJson === this.json);

	#history = $state<string[]>([]);
	#future = $state<string[]>([]);
	#lastKey: string | null = null;
	#lastTime = 0;
	canUndo = $derived(this.#history.length > 0);
	canRedo = $derived(this.#future.length > 0);

	constructor(catalog: Catalog, spec: PipelineSpec, stored?: { id: string; version: number }) {
		this.catalog = catalog;
		this.spec = clone(spec);
		this.id = stored?.id ?? null;
		this.version = stored?.version ?? null;
		this.#saved = stored ? JSON.stringify(this.spec) : '';
	}

	// ---- History ----

	/**
	 * Record the definition before a change. Changes with the same `key` in quick succession
	 * (typing in a field) are undone together.
	 */
	checkpoint(key?: string): void {
		const now = Date.now();
		if (key && key === this.#lastKey && now - this.#lastTime < 1500) {
			this.#lastTime = now;
			return;
		}
		this.#lastKey = key ?? null;
		this.#lastTime = now;
		this.#history = [...this.#history.slice(-HISTORY + 1), this.json];
		this.#future = [];
	}

	undo(): void {
		const prev = this.#history.at(-1);
		if (prev === undefined) return;
		this.#future = [...this.#future, this.json];
		this.#history = this.#history.slice(0, -1);
		this.#restore(prev);
	}

	redo(): void {
		const next = this.#future.at(-1);
		if (next === undefined) return;
		this.#history = [...this.#history, this.json];
		this.#future = this.#future.slice(0, -1);
		this.#restore(next);
	}

	#restore(json: string): void {
		this.spec = JSON.parse(json) as PipelineSpec;
		this.#lastKey = null;
		const s = this.selection;
		if (s?.kind === 'node' && !nodeById(this.spec, s.id)) this.selection = null;
		if (s?.kind === 'edge' && !this.spec.edges[s.index]) this.selection = null;
		if (s?.kind === 'trigger' && !this.spec.triggers.some((t) => t.id === s.id))
			this.selection = null;
	}

	// ---- Nodes ----

	node(id: string): NodeSpec | undefined {
		return nodeById(this.spec, id);
	}

	/** Add a node of an operator with its centre at a point; returns its id. */
	addNode(
		operator: string,
		centre: { x: number; y: number },
		params: Record<string, unknown> = {}
	): string {
		this.checkpoint();
		const op = this.catalog.op(operator);
		const { w, h } = sizeOf(op);
		const id = uniqueId(
			baseId(operator),
			this.spec.nodes.map((n) => n.id)
		);
		this.spec.nodes.push({
			id,
			operator,
			params,
			ui: { x: snap(centre.x - w / 2), y: snap(centre.y - h / 2) }
		});
		this.selection = { kind: 'node', id };
		return id;
	}

	duplicateNode(id: string): void {
		const node = this.node(id);
		if (!node) return;
		this.checkpoint();
		const copy = clone(node);
		copy.id = uniqueId(
			baseId(node.operator),
			this.spec.nodes.map((n) => n.id)
		);
		copy.ui = { ...copy.ui, x: (node.ui?.x ?? 0) + 40, y: (node.ui?.y ?? 0) + 40 };
		this.spec.nodes.push(copy);
		this.selection = { kind: 'node', id: copy.id };
	}

	moveNode(id: string, x: number, y: number): void {
		const node = this.node(id);
		if (node) node.ui = { ...node.ui, x, y };
	}

	/** Rename a node; returns the reason if the id cannot be used. */
	renameNode(from: string, to: string): string | null {
		if (from === to) return null;
		if (!ID_PATTERN.test(to)) return 'Letters, digits, "_" and "-", up to 64';
		if (this.node(to)) return `${to} is taken`;
		this.checkpoint();
		renameNode(this.spec, from, to);
		if (this.selection?.kind === 'node' && this.selection.id === from)
			this.selection = { kind: 'node', id: to };
		return null;
	}

	/** Change a node's fields (not its id); typing in the same field is undone at once. */
	updateNode(id: string, patch: Partial<Omit<NodeSpec, 'id'>>, key?: string): void {
		const node = this.node(id);
		if (!node) return;
		this.checkpoint(key ? `node:${id}:${key}` : undefined);
		Object.assign(node, patch);
		for (const [k, v] of Object.entries(patch)) {
			if (v === undefined) delete (node as unknown as Record<string, unknown>)[k];
		}
	}

	removeNode(id: string): void {
		this.checkpoint();
		removeNode(this.spec, id);
		if (this.selection?.kind === 'node' && this.selection.id === id) this.selection = null;
		else if (this.selection?.kind === 'edge') this.selection = null;
	}

	// ---- Edges ----

	/** Connect an output to an input; an input that takes one edge gives up its old one. */
	connectData(from: { node: string; port: string }, to: { node: string; port: string }): Check {
		const check = canConnect(this.catalog, this.spec, from, to);
		if (!check.ok) return check;
		this.checkpoint();
		const edge: EdgeSpec = { from: `${from.node}.${from.port}`, to: `${to.node}.${to.port}` };
		if (check.replaces !== undefined) this.spec.edges[check.replaces] = edge;
		else this.spec.edges.push(edge);
		this.selection = {
			kind: 'edge',
			index: check.replaces ?? this.spec.edges.length - 1
		};
		return check;
	}

	/** Bind an output to a parameter of a node, replacing an earlier binding of it. */
	connectBinding(
		from: { node: string; port: string },
		toNode: string,
		param: string,
		shape: BindShape
	): void {
		this.checkpoint();
		const target = this.node(toNode);
		const columns = (() => {
			const src = this.node(from.node);
			return src ? (this.catalog.output(src.operator, from.port)?.columns ?? []) : [];
		})();
		const edge: EdgeSpec = {
			from: `${from.node}.${from.port}`,
			to: `${toNode}.param:${param}`,
			bind: defaultBind(columns, shape)
		};
		const existing = this.spec.edges.findIndex((e) => e.to === edge.to);
		if (existing >= 0) this.spec.edges[existing] = edge;
		else this.spec.edges.push(edge);
		// A bound value replaces the static one: drop it, so the node does not set both.
		if (target && param in target.params) {
			const params = { ...target.params };
			delete params[param];
			target.params = params;
		}
		this.selection = { kind: 'edge', index: existing >= 0 ? existing : this.spec.edges.length - 1 };
	}

	/** Make a node wait for another. */
	connectAfter(from: string, to: string): Check {
		if (wouldCycle(this.spec, from, to)) return { ok: false, reason: 'That would make a cycle' };
		if (this.spec.edges.some((e) => e.kind === 'after' && e.from === from && e.to === to))
			return { ok: false, reason: 'Already ordered' };
		this.checkpoint();
		this.spec.edges.push({ from, to, kind: 'after' });
		this.selection = { kind: 'edge', index: this.spec.edges.length - 1 };
		return { ok: true };
	}

	setBind(index: number, bind: BindSpec, key = 'bind'): void {
		const edge = this.spec.edges[index];
		if (!edge) return;
		this.checkpoint(`edge:${index}:${key}`);
		edge.bind = bind;
	}

	removeEdge(index: number): void {
		if (!this.spec.edges[index]) return;
		this.checkpoint();
		this.spec.edges.splice(index, 1);
		this.selection = null;
	}

	// ---- Triggers ----

	trigger(id: string): Trigger | undefined {
		return this.spec.triggers.find((t) => t.id === id);
	}

	addTrigger(
		type: TriggerType,
		at?: { x: number; y: number },
		log?: { namespace: string; log: string }
	): string {
		this.checkpoint();
		const id = uniqueId(
			type === 'schedule' ? 'schedule' : type === 'data' ? 'new_events' : 'after_pipeline',
			this.spec.triggers.map((t) => t.id)
		);
		const source = this.spec.nodes.find((n) => n.operator === 'source.log');
		const trigger: Trigger =
			type === 'schedule'
				? { id, type, cron: '0 * * * *' }
				: type === 'data'
					? {
							id,
							type,
							log_name: toText(source?.params.log_name ?? log?.log),
							storage_namespace: toText(
								source?.params.storage_namespace ?? log?.namespace,
								'siesta'
							),
							min_new_events: 1
						}
					: { id, type, pipeline_id: '', on: ['completed'] };
		this.spec.triggers.push(trigger);
		const ui = (this.spec.ui ??= {});
		const positions = (ui.triggers ??= {});
		if (at) positions[id] = { x: snap(at.x - 24), y: snap(at.y - 24) };
		else layoutTriggers(this.spec);
		this.selection = { kind: 'trigger', id };
		return id;
	}

	moveTrigger(id: string, x: number, y: number): void {
		const ui = (this.spec.ui ??= {});
		(ui.triggers ??= {})[id] = { x, y };
	}

	/** Replace a trigger's definition; a new id carries its position along. */
	updateTrigger(id: string, next: Trigger, key?: string): void {
		const i = this.spec.triggers.findIndex((t) => t.id === id);
		if (i < 0) return;
		this.checkpoint(key ? `trigger:${id}:${key}` : undefined);
		this.spec.triggers[i] = next;
		if (next.id !== id) {
			const positions = this.spec.ui?.triggers;
			if (positions?.[id]) {
				positions[next.id] = positions[id];
				delete positions[id];
			}
			if (this.selection?.kind === 'trigger' && this.selection.id === id)
				this.selection = { kind: 'trigger', id: next.id };
		}
	}

	removeTrigger(id: string): void {
		this.checkpoint();
		this.spec.triggers = this.spec.triggers.filter((t) => t.id !== id);
		if (this.spec.ui?.triggers) delete this.spec.ui.triggers[id];
		if (this.selection?.kind === 'trigger' && this.selection.id === id) this.selection = null;
	}

	// ---- Whole pipeline ----

	update(
		patch: Partial<
			Pick<PipelineSpec, 'name' | 'description' | 'enabled' | 'concurrency' | 'max_parallel'>
		>,
		key?: string
	): void {
		this.checkpoint(key ? `pipeline:${key}` : undefined);
		Object.assign(this.spec, patch);
	}

	removeSelection(): void {
		const s = this.selection;
		if (s?.kind === 'node') this.removeNode(s.id);
		else if (s?.kind === 'edge') this.removeEdge(s.index);
		else if (s?.kind === 'trigger') this.removeTrigger(s.id);
	}

	layout(): void {
		this.checkpoint();
		autoLayout(this.catalog, this.spec);
	}

	/** Replace the whole definition (an import), as one undoable change. */
	replace(spec: PipelineSpec): void {
		this.checkpoint();
		this.spec = clone(spec);
		this.selection = null;
	}

	// ---- Validation and saving ----

	async validate(signal?: AbortSignal): Promise<void> {
		const json = this.json;
		this.validating = true;
		try {
			const result = await pipelinesApi.validate(JSON.parse(json) as PipelineSpec, this.id, signal);
			if (signal?.aborted) return;
			this.validation = result;
			this.#validatedJson = json;
			this.validationError = null;
		} catch (e) {
			if (signal?.aborted) return;
			this.validationError = e instanceof Error ? e.message : String(e);
		} finally {
			if (!signal?.aborted) this.validating = false;
		}
	}

	/** Record a stored pipeline as saved (after create, update or inspect). */
	markSaved(response: PipelineResponse): void {
		this.id = response.pipeline.id;
		this.version = response.pipeline.version;
		this.spec.enabled = response.pipeline.enabled;
		this.#saved = this.json;
	}

	/** Issues of each node, edge and trigger, and those of the whole pipeline. */
	issues = $derived.by(() => {
		const v = this.validation;
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built afresh on each run, never mutated after
		const nodes = new Map<string, Issues>();
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built afresh on each run, never mutated after
		const edges = new Map<number, Issues>();
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built afresh on each run, never mutated after
		const triggers = new Map<string, Issues>();
		const general: Issues = { errors: [], warnings: [] };
		if (!v) return { nodes, edges, triggers, general };
		const add = <K>(map: Map<K, Issues>, key: K, issue: ValidationIssue, level: keyof Issues) => {
			const entry = map.get(key) ?? { errors: [], warnings: [] };
			entry[level].push(issue);
			map.set(key, entry);
		};
		for (const level of ['errors', 'warnings'] as const) {
			for (const issue of v[level]) {
				// Edge indices refer to the validated definition: only trusted while it is current.
				if (issue.edge_index !== null && issue.edge_index !== undefined && this.fresh)
					add(edges, issue.edge_index, issue, level);
				if (issue.node_id) add(nodes, issue.node_id, issue, level);
				else if (issue.trigger_id) add(triggers, issue.trigger_id, issue, level);
				else if (issue.edge_index === null || issue.edge_index === undefined)
					general[level].push(issue);
			}
		}
		return { nodes, edges, triggers, general };
	});

	/** The edges that end at a node, by kind. */
	edgesInto(id: string): { index: number; edge: EdgeSpec }[] {
		return this.spec.edges
			.map((edge, index) => ({ edge, index }))
			.filter(({ edge }) => parseEndpoint(edge.to).node === id);
	}

	/** Nodes this node waits for through "after" edges. */
	afterOf(id: string): string[] {
		return this.spec.edges.filter((e) => edgeKind(e) === 'after' && e.to === id).map((e) => e.from);
	}
}
