<!--
	The properties of what is selected on the canvas: a node (its parameters, the parameters set
	by bindings, its run), an edge (a binding's settings), a trigger, or else the pipeline.
-->
<script lang="ts">
	import { toText } from '#lib/util/text.js';
	import {
		alertCircle,
		arrowForward,
		copyOutline,
		eyeOutline,
		informationCircleOutline,
		trashOutline,
		warning
	} from 'ionicons/icons';
	import type { FieldHints } from '#lib/components/schema/hints.js';
	import SchemaFields from '#lib/components/schema/SchemaFields.svelte';
	import StateBadge from '#lib/components/StateBadge.svelte';
	import type { JsonSchema } from '#lib/features/form/jsonschema.js';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { formatDuration, formatNumber } from '#lib/util/format.js';
	import type { NodeRunState, RunStatus, ValidationIssue } from './api';
	import type { Issues, PipelineEditor } from './editor.svelte';
	import {
		bindOptions,
		boundParams,
		edgeKind,
		outputType,
		parseEndpoint,
		type BindSpec,
		type NodeSpec,
		type Trigger
	} from './model';
	import { CATEGORIES, TRIGGERS, operatorIcon } from './notation';

	let {
		editor,
		run = null,
		pipelines = [],
		onview
	}: {
		editor: PipelineEditor;
		run?: RunStatus | null;
		/** Other stored pipelines, for "after a pipeline" triggers. */
		pipelines?: { id: string; name: string }[];
		/** Show an output of a node of the run. */
		onview: (node: string, port: string) => void;
	} = $props();

	const catalog = $derived(editor.catalog);
	const root = $derived(catalog.pipelineSchema as JsonSchema);
	const defs = $derived(root.$defs ?? {});
	const sel = $derived(editor.selection);

	const namespaces = $derived(logContext.namespaces.map((n) => n.name));
	const logsOf = (ns: unknown) =>
		logContext.namespaces.find((n) => n.name === (ns || 'siesta'))?.logs ?? [];

	/** Field errors of the validation, by parameter path. */
	function fieldErrors(issues: Issues | undefined): Record<string, string> {
		const out: Record<string, string> = {};
		for (const i of issues?.errors ?? []) if (i.field) out[i.field] = i.message;
		return out;
	}

	// ---- Node ----

	const node = $derived(sel?.kind === 'node' ? editor.node(sel.id) : undefined);
	const op = $derived(node ? catalog.op(node.operator) : undefined);
	const nodeIssues = $derived(node ? editor.issues.nodes.get(node.id) : undefined);
	const nodeRun = $derived<NodeRunState | undefined>(node ? run?.nodes?.[node.id] : undefined);

	let idText = $state('');
	let idError = $state<string | null>(null);
	$effect.pre(() => {
		idText = node?.id ?? '';
		idError = null;
	});
	function commitId() {
		if (!node || idText.trim() === node.id) return;
		idError = editor.renameNode(node.id, idText.trim());
	}

	const bound = $derived.by(() => {
		if (!node) return {};
		const out: Record<string, string> = {};
		for (const [param, i] of Object.entries(boundParams(editor.spec, node.id))) {
			const e = editor.spec.edges[i];
			out[param] = `Set by ${e.from}${e.bind?.as ? ` as ${e.bind.as}` : ''}`;
		}
		return out;
	});

	/** Known columns of the table that reaches a node's `input`, for column fields. */
	const inputColumns = $derived.by(() => {
		if (!node) return [];
		const edge = editor.spec.edges.find(
			(e) => edgeKind(e) === 'data' && parseEndpoint(e.to).node === node.id
		);
		if (!edge) return [];
		const src = parseEndpoint(edge.from);
		const srcNode = editor.node(src.node);
		return srcNode && src.port ? (catalog.output(srcNode.operator, src.port)?.columns ?? []) : [];
	});

	const paramHints = $derived.by((): FieldHints => {
		if (!node) return {};
		const cols = inputColumns.length ? { suggestions: inputColumns } : {};
		return {
			log_name:
				node.operator === 'source.log'
					? { suggestions: logsOf(node.params.storage_namespace) }
					: {},
			storage_namespace: { suggestions: namespaces },
			'query.pattern': { mono: true, placeholder: 'e.g. paid !packed shipped' },
			message: { wide: true, placeholder: 'e.g. {value} bottleneck(s) in {pipeline}' },
			'metric.column': cols,
			'metric.where.*.column': cols,
			'where.*.column': cols,
			key_columns: inputColumns.length
				? { placeholder: `e.g. ${inputColumns.slice(0, 2).join(', ')}` }
				: {},
			key_column: cols,
			url: { placeholder: 'https://example.org/hooks/siesta' }
		};
	});

	const incoming = $derived(node ? editor.edgesInto(node.id) : []);
	const outgoing = $derived(
		node
			? editor.spec.edges
					.map((edge, index) => ({ edge, index }))
					.filter(({ edge }) => parseEndpoint(edge.from).node === node.id)
			: []
	);

	function setNode(patch: Partial<Omit<NodeSpec, 'id'>>, key: string) {
		if (node) editor.updateNode(node.id, patch, key);
	}

	// ---- Edge ----

	const edgeIndex = $derived(sel?.kind === 'edge' ? sel.index : -1);
	const edge = $derived(edgeIndex >= 0 ? editor.spec.edges[edgeIndex] : undefined);
	const kind = $derived(edge ? edgeKind(edge) : null);
	const edgeIssues = $derived(edgeIndex >= 0 ? editor.issues.edges.get(edgeIndex) : undefined);
	const from = $derived(edge ? parseEndpoint(edge.from) : null);
	const to = $derived(edge ? parseEndpoint(edge.to) : null);
	const sourceColumns = $derived.by(() => {
		if (!from?.port) return [];
		const n = editor.node(from.node);
		return n ? (catalog.output(n.operator, from.port)?.columns ?? []) : [];
	});
	const sourceType = $derived(
		from?.port ? outputType(catalog, editor.spec, from.node, from.port) : null
	);
	const allowedShapes = $derived.by(() => {
		if (!edge || kind !== 'binding' || !from?.port || !to?.param) return [];
		const opt = bindOptions(
			catalog,
			{ ...editor.spec, edges: editor.spec.edges.filter((_, i) => i !== edgeIndex) },
			{ node: from.node, port: from.port },
			to.node
		).find((o) => o.param === to.param);
		return opt?.shapes ?? [];
	});
	const bindHints = $derived.by((): FieldHints => {
		const cols = sourceColumns.length ? { suggestions: sourceColumns } : {};
		const shape = (v: Record<string, unknown>) => toText(v.as);
		const isTable = sourceType === 'table';
		const isJson = sourceType === 'json';
		return {
			as: {
				label: 'Shape',
				options: (allowedShapes.length ? allowedShapes : [String(edge?.bind?.as ?? 'list')]).map(
					(s) => ({
						value: s,
						label: SHAPES[s] ?? s
					})
				)
			},
			columns: {
				...cols,
				showIf: () => isTable,
				placeholder: sourceColumns.length
					? `e.g. ${sourceColumns.slice(0, 2).join(', ')}`
					: 'all columns',
				help: 'Columns used: one for list, value and format; two for pairs.'
			},
			where: { showIf: () => isTable, label: 'Only rows where' },
			'where.*.column': cols,
			order_by: { ...cols, showIf: () => isTable },
			descending: { showIf: (v) => isTable && !!v.order_by },
			agg: { showIf: (v) => shape(v) === 'value' && isTable, label: 'Aggregate' },
			path: { showIf: () => isJson, mono: true },
			template: { showIf: (v) => shape(v) === 'format', mono: true },
			separator: { showIf: (v) => shape(v) === 'format' }
		};
	});
	const SHAPES: Record<string, string> = {
		list: 'list — values of a column',
		pairs: 'pairs — [a, b] of two columns',
		value: 'value — one value',
		rows: 'rows — the rows as objects',
		format: 'format — a text from a template',
		trace_group: 'trace group — the traces as a group'
	};

	// ---- Trigger ----

	const trigger = $derived(sel?.kind === 'trigger' ? editor.trigger(sel.id) : undefined);
	const triggerIssues = $derived(trigger ? editor.issues.triggers.get(trigger.id) : undefined);
	const triggerSchema = $derived(
		trigger
			? defs[
					trigger.type === 'schedule'
						? 'ScheduleTrigger'
						: trigger.type === 'data'
							? 'DataTrigger'
							: 'PipelineTrigger'
				]
			: undefined
	);
	const triggerHints = $derived.by((): FieldHints => ({
		id: { help: 'Letters, digits, "_" and "-".' },
		cron: {
			mono: true,
			placeholder: '*/30 * * * *',
			help: 'Five fields, in UTC: minute hour day month weekday.'
		},
		interval_seconds: { placeholder: 'instead of cron, e.g. 900' },
		log_name: {
			suggestions: logsOf(
				(trigger as { storage_namespace?: string } | undefined)?.storage_namespace
			)
		},
		storage_namespace: { suggestions: namespaces },
		pipeline_id: {
			options: pipelines.length
				? pipelines.map((p) => ({ value: p.id, label: `${p.name} (${p.id.slice(0, 6)})` }))
				: undefined,
			suggestions: pipelines.map((p) => p.id)
		}
	}));
	let triggerError = $state<string | null>(null);
	function setTrigger(next: Record<string, unknown> | undefined) {
		if (!trigger || !next) return;
		const id = toText(next.id);
		if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
			triggerError = 'The id: letters, digits, "_" and "-", up to 64';
			return;
		}
		if (id !== trigger.id && editor.trigger(id)) {
			triggerError = `${id} is taken`;
			return;
		}
		triggerError = null;
		editor.updateTrigger(trigger.id, { ...next, type: trigger.type } as Trigger, 'fields');
	}

	// ---- Pipeline ----

	const general = $derived(editor.issues.general);
	const plan = $derived(editor.validation?.plan ?? []);

	const issueList = (
		i: Issues | undefined
	): (ValidationIssue & { level: 'error' | 'warning' })[] => [
		...(i?.errors ?? []).map((x) => ({ ...x, level: 'error' as const })),
		...(i?.warnings ?? []).map((x) => ({ ...x, level: 'warning' as const }))
	];

	const summaryText = (s: Record<string, unknown>) => {
		const parts: string[] = [];
		if (typeof s.rows === 'number') parts.push(`${formatNumber(s.rows)} rows`);
		if (typeof s.traces === 'number') parts.push(`${formatNumber(s.traces)} traces`);
		if (typeof s.count === 'number') parts.push(`${formatNumber(s.count)}`);
		if (Array.isArray(s.keys)) parts.push(`${s.keys.length} keys`);
		if (typeof s.alerts === 'number') parts.push(`${s.alerts} alerts`);
		return parts.join(' · ') || toText(s.type);
	};
</script>

{#snippet issuesBlock(i: Issues | undefined)}
	{#if issueList(i).length}
		<ul class="issues">
			{#each issueList(i) as x, k (k)}
				<li class={x.level}>
					<ion-icon icon={x.level === 'error' ? alertCircle : warning} aria-hidden="true"
					></ion-icon>
					<span>
						{#if x.field}<code>{x.field}</code>
						{/if}{x.message}
					</span>
				</li>
			{/each}
		</ul>
	{/if}
{/snippet}

<div class="inspector">
	{#if node}
		<header class={['head', `c-${op?.category ?? 'unknown'}`]}>
			<span class="glyph">
				<ion-icon icon={operatorIcon(node.operator, op?.category)} aria-hidden="true"></ion-icon>
			</span>
			<div class="titles">
				<span class="kicker">
					{op ? CATEGORIES[op.category].label.replace(/s$/, '') : 'Unknown step'}
				</span>
				<h2>{op?.title ?? node.operator}</h2>
			</div>
			<div class="tools">
				<button
					type="button"
					title="Duplicate"
					aria-label="Duplicate"
					onclick={() => editor.duplicateNode(node.id)}
				>
					<ion-icon icon={copyOutline}></ion-icon>
				</button>
				<button
					type="button"
					class="danger"
					title="Delete (Del)"
					aria-label="Delete"
					onclick={() => editor.removeNode(node.id)}
				>
					<ion-icon icon={trashOutline}></ion-icon>
				</button>
			</div>
		</header>
		{#if op?.description}
			<details class="about">
				<summary>
					<ion-icon icon={informationCircleOutline} aria-hidden="true"
					></ion-icon>{op.description.split('\n')[0]}
				</summary>
				<p>{op.description}</p>
			</details>
		{/if}

		{@render issuesBlock(nodeIssues)}

		{#if nodeRun}
			<section class="run">
				<div class="row">
					<StateBadge
						state={nodeRun.state === 'pending' || nodeRun.state === 'skipped'
							? 'queued'
							: nodeRun.state}
					/>
					<span class="faint">
						{nodeRun.state === 'skipped'
							? 'skipped'
							: nodeRun.duration !== null && nodeRun.duration !== undefined
								? formatDuration(nodeRun.duration)
								: nodeRun.state}
					</span>
				</div>
				{#if nodeRun.error}<p class="run-error">{nodeRun.error}</p>{/if}
				{#if nodeRun.reason}<p class="faint small">{nodeRun.reason}</p>{/if}
				{#if nodeRun.bindings && Object.keys(nodeRun.bindings).length}
					<div class="kv-title">Bound values</div>
					<dl class="kv">
						{#each Object.entries(nodeRun.bindings) as [k, v] (k)}
							<dt>{k}</dt>
							<dd><code>{JSON.stringify(v)}</code></dd>
						{/each}
					</dl>
				{/if}
				{#if nodeRun.outputs && Object.keys(nodeRun.outputs).length}
					<div class="kv-title">Outputs</div>
					<ul class="outs">
						{#each Object.entries(nodeRun.outputs) as [port, s] (port)}
							<li>
								<code>{port}</code>
								<span class="faint">{summaryText((s ?? {}) as Record<string, unknown>)}</span>
								{#if nodeRun.files?.[port]?.length && run?.pid}
									<button type="button" class="view" onclick={() => onview(node.id, port)}>
										<ion-icon icon={eyeOutline} aria-hidden="true"></ion-icon>View
									</button>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
				{#if nodeRun.summary && Object.keys(nodeRun.summary).length}
					<dl class="kv">
						{#each Object.entries(nodeRun.summary) as [k, v] (k)}
							<dt>{k}</dt>
							<dd>{toText(v)}</dd>
						{/each}
					</dl>
				{/if}
			</section>
		{/if}

		<section>
			<div class="pair">
				<label class="f">
					<span>Id</span>
					<input
						value={idText}
						class={{ bad: !!idError }}
						oninput={(e) => (idText = e.currentTarget.value)}
						onblur={commitId}
						onkeydown={(e) => e.key === 'Enter' && commitId()}
						spellcheck="false"
					/>
					{#if idError}<small class="err">{idError}</small>{/if}
				</label>
				<label class="f">
					<span>Label</span>
					<input
						value={node.label ?? ''}
						placeholder={node.id}
						oninput={(e) => setNode({ label: e.currentTarget.value || undefined }, 'label')}
					/>
				</label>
			</div>
		</section>

		{#if op}
			<section>
				<h3>Parameters</h3>
				{#if Object.keys(op.params_schema.properties ?? {}).length}
					<SchemaFields
						schema={op.params_schema as JsonSchema}
						bind:value={() => node.params, (v) => setNode({ params: v ?? {} }, 'params')}
						layout="stack"
						hints={paramHints}
						errors={fieldErrors(nodeIssues)}
						{bound}
					/>
				{:else}
					<p class="faint small">This step has no parameters.</p>
				{/if}
				{#if Object.keys(op.bindable).length}
					<p class="faint small bindable">
						Can be set by a result: {Object.keys(op.bindable)
							.map((k) => `${k} (${op.bindable[k].join('/')})`)
							.join(', ')}. Drag an output onto the top of the node.
					</p>
				{/if}
			</section>
		{/if}

		<section>
			<h3>Connections</h3>
			{#if !incoming.length && !outgoing.length}
				<p class="faint small">Not connected.</p>
			{/if}
			<ul class="conns">
				{#each incoming as { edge: e, index } (index)}
					<li>
						<button type="button" onclick={() => (editor.selection = { kind: 'edge', index })}>
							<span class="k k-{edgeKind(e)}">
								{edgeKind(e) === 'binding' ? 'param' : edgeKind(e) === 'after' ? 'after' : 'in'}
							</span>
							<code>{e.from}</code><ion-icon icon={arrowForward} aria-hidden="true"
							></ion-icon><code>{e.to.replace(`${node.id}.`, '')}</code>
						</button>
					</li>
				{/each}
				{#each outgoing as { edge: e, index } (index)}
					<li>
						<button type="button" onclick={() => (editor.selection = { kind: 'edge', index })}>
							<span class="k out">out</span>
							<code>{e.from.replace(`${node.id}.`, '')}</code><ion-icon
								icon={arrowForward}
								aria-hidden="true"
							></ion-icon><code>{e.to}</code>
						</button>
					</li>
				{/each}
			</ul>
		</section>

		<section>
			<h3>When something goes wrong</h3>
			<SchemaFields
				schema={defs.NodeSpec ?? {}}
				{root}
				bind:value={
					() => ({ on_error: node.on_error, on_empty_binding: node.on_empty_binding }),
					(v) =>
						setNode(
							{
								on_error: v?.on_error,
								on_empty_binding: v?.on_empty_binding
							},
							'options'
						)
				}
				only={['on_error', ...(Object.keys(bound).length ? ['on_empty_binding'] : [])]}
				layout="stack"
				hints={{
					on_error: {
						label: 'If it fails',
						options: [
							{ value: 'fail_run', label: 'Fail the run' },
							{ value: 'continue', label: 'Skip what follows it, continue the rest' }
						]
					},
					on_empty_binding: {
						label: 'If a binding yields nothing',
						options: [
							{ value: 'skip', label: 'Skip the node' },
							{ value: 'use_default', label: 'Run with the static or default value' }
						]
					}
				}}
			/>
		</section>
	{:else if edge && from && to}
		<header class="head c-edge">
			<span class="glyph edge-glyph k-{kind}"></span>
			<div class="titles">
				<span class="kicker">
					{kind === 'binding' ? 'Binding' : kind === 'after' ? 'Ordering' : 'Data flow'}
				</span>
				<h2>
					{#if kind === 'binding'}{to.param}{:else if kind === 'after'}{from.node} then {to.node}{:else}{from.port}
						→ {to.port}{/if}
				</h2>
			</div>
			<div class="tools">
				<button
					type="button"
					class="danger"
					title="Delete (Del)"
					aria-label="Delete"
					onclick={() => editor.removeEdge(edgeIndex)}
				>
					<ion-icon icon={trashOutline}></ion-icon>
				</button>
			</div>
		</header>
		<div class="route">
			<button type="button" onclick={() => (editor.selection = { kind: 'node', id: from.node })}>
				<code>{edge.from}</code>
			</button>
			<ion-icon icon={arrowForward} aria-hidden="true"></ion-icon>
			<button type="button" onclick={() => (editor.selection = { kind: 'node', id: to.node })}>
				<code>{edge.to}</code>
			</button>
		</div>
		{@render issuesBlock(edgeIssues)}

		{#if kind === 'binding'}
			<p class="faint small">
				Each run, the {sourceType ?? ''} result of <code>{from.node}</code> sets the parameter
				<code>{to.param}</code> of <code>{to.node}</code>.
				{#if sourceType === 'table'}Its rows are filtered, ordered and cut first.{/if}
			</p>
			<section>
				<SchemaFields
					schema={defs.BindSpec ?? {}}
					{root}
					bind:value={
						() => (edge.bind ?? { as: 'list' }) as Record<string, unknown>,
						(v) => editor.setBind(edgeIndex, (v ?? { as: 'list' }) as unknown as BindSpec)
					}
					only={[
						'as',
						'columns',
						'where',
						'order_by',
						'descending',
						'limit',
						'agg',
						'path',
						'template',
						'separator'
					]}
					layout="stack"
					hints={bindHints}
					errors={fieldErrors(edgeIssues)}
				/>
			</section>
		{:else if kind === 'after'}
			<p class="faint small">
				<code>{to.node}</code> starts only once <code>{from.node}</code> has finished. No data passes.
			</p>
		{:else}
			<p class="faint small">
				The <b>{sourceType ?? 'unknown'}</b> output <code>{from.port}</code> of
				<code>{from.node}</code>
				is the input
				<code>{to.port}</code> of <code>{to.node}</code>.
			</p>
		{/if}
	{:else if trigger && triggerSchema}
		<header class="head c-trigger">
			<span class="glyph event">
				<ion-icon icon={TRIGGERS[trigger.type].icon} aria-hidden="true"></ion-icon>
			</span>
			<div class="titles">
				<span class="kicker">Trigger</span>
				<h2>{TRIGGERS[trigger.type].label}</h2>
			</div>
			<div class="tools">
				<button
					type="button"
					class="danger"
					title="Delete (Del)"
					aria-label="Delete"
					onclick={() => editor.removeTrigger(trigger.id)}
				>
					<ion-icon icon={trashOutline}></ion-icon>
				</button>
			</div>
		</header>
		<p class="faint small">
			{TRIGGERS[trigger.type].about}. Triggers start the pipeline only while it is saved and
			enabled; the watchdog checks them.
		</p>
		{@render issuesBlock(triggerIssues)}
		{#if triggerError}<p class="run-error">{triggerError}</p>{/if}
		<section>
			<SchemaFields
				schema={triggerSchema}
				{root}
				bind:value={() => trigger as unknown as Record<string, unknown>, setTrigger}
				hide={['type']}
				layout="stack"
				hints={triggerHints}
				errors={fieldErrors(triggerIssues)}
			/>
		</section>
	{:else}
		<header class="head c-pipeline">
			<div class="titles">
				<span class="kicker">Pipeline</span>
				<h2>{editor.spec.name || 'Untitled'}</h2>
			</div>
		</header>
		{@render issuesBlock(general)}
		<section>
			<SchemaFields
				schema={root}
				bind:value={
					() => ({
						name: editor.spec.name,
						description: editor.spec.description,
						enabled: editor.spec.enabled,
						concurrency: editor.spec.concurrency,
						max_parallel: editor.spec.max_parallel
					}),
					(v) =>
						editor.update(
							{
								name: String(v?.name ?? ''),
								description: v?.description,
								enabled: v?.enabled,
								concurrency: v?.concurrency,
								max_parallel: v?.max_parallel
							},
							'settings'
						)
				}
				only={['name', 'description', 'enabled', 'concurrency', 'max_parallel']}
				layout="stack"
				hints={{
					description: { rows: 2 },
					enabled: { label: 'Start on its triggers' },
					concurrency: {
						options: [
							{ value: 'skip', label: 'Skip a trigger while a run is active' },
							{ value: 'queue', label: 'Queue one run' }
						]
					}
				}}
			/>
		</section>

		<section>
			<h3>Triggers</h3>
			{#if editor.spec.triggers.length}
				<ul class="conns">
					{#each editor.spec.triggers as t (t.id)}
						<li>
							<button
								type="button"
								onclick={() => (editor.selection = { kind: 'trigger', id: t.id })}
							>
								<ion-icon icon={TRIGGERS[t.type].icon} aria-hidden="true"></ion-icon><b>{t.id}</b>
								<span class="faint">{TRIGGERS[t.type].label}</span>
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="faint small">
					None: the pipeline runs only when started. Drag a trigger from the palette.
				</p>
			{/if}
		</section>

		{#if plan.length}
			<section>
				<h3>Execution plan</h3>
				<p class="faint small">The steps of a stage run in parallel.</p>
				<ol class="plan">
					{#each plan as stage, i (i)}
						<li>
							<span class="stage">{i + 1}</span>
							<span class="chips">
								{#each stage as id (id)}
									<button
										type="button"
										class="chip"
										onclick={() => (editor.selection = { kind: 'node', id })}
									>
										{id}
									</button>
								{/each}
							</span>
						</li>
					{/each}
				</ol>
			</section>
		{/if}

		<section class="legend">
			<h3>Notation</h3>
			<ul>
				<li><span class="lg lg-event"></span>Trigger (start event)</li>
				<li><span class="lg lg-store"></span>Log source (data store)</li>
				<li><span class="lg lg-task"></span>Method (task)</li>
				<li><span class="lg lg-gateway"></span>Condition (gateway)</li>
				<li><span class="lg lg-end"></span>Sink (end event)</li>
				<li><span class="lg lg-line"></span>Data flow</li>
				<li><span class="lg lg-dash"></span>Binding to a parameter</li>
				<li><span class="lg lg-dot"></span>Run after (no data)</li>
			</ul>
		</section>
	{/if}
</div>

<style>
	.inspector {
		--c-source: #0f8f80;
		--c-query: #257de0;
		--c-mining: #4b4fb0;
		--c-analyser: #8a4fd0;
		--c-condition: #b87400;
		--c-sink: #3a4058;
		--c-trigger: #0a8a1f;
		padding: 14px 16px 24px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	:global(.ion-palette-dark) .inspector {
		--c-source: #2cc2ad;
		--c-query: #4f9cf0;
		--c-mining: #8b8ff0;
		--c-analyser: #b384f0;
		--c-condition: #f0b030;
		--c-sink: #c4c8d6;
		--c-trigger: #4cc95a;
	}
	.head {
		display: flex;
		align-items: center;
		gap: 10px;
		--c: var(--ion-color-primary);
	}
	.c-source {
		--c: var(--c-source);
	}
	.c-query {
		--c: var(--c-query);
	}
	.c-mining {
		--c: var(--c-mining);
	}
	.c-analyser {
		--c: var(--c-analyser);
	}
	.c-condition {
		--c: var(--c-condition);
	}
	.c-sink {
		--c: var(--c-sink);
	}
	.c-trigger {
		--c: var(--c-trigger);
	}
	.c-edge,
	.c-pipeline {
		--c: var(--s-text-2);
	}
	.glyph {
		flex: none;
		width: 36px;
		height: 36px;
		display: grid;
		place-items: center;
		border-radius: 10px;
		border: 2px solid var(--c);
		color: var(--c);
		font-size: 18px;
	}
	.glyph.event {
		border-radius: 50%;
	}
	.edge-glyph {
		border: none;
		background: linear-gradient(var(--c), var(--c)) center / 26px 2px no-repeat;
	}
	.edge-glyph.k-binding {
		background: repeating-linear-gradient(
				90deg,
				var(--ion-color-secondary) 0 6px,
				transparent 6px 10px
			)
			center / 26px 2px no-repeat;
	}
	.edge-glyph.k-after {
		background: repeating-linear-gradient(90deg, var(--s-text-3) 0 2px, transparent 2px 6px)
			center / 26px 2px no-repeat;
	}
	.titles {
		flex: 1;
		min-width: 0;
	}
	.kicker {
		font-size: 0.68rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.07em;
		color: var(--c);
	}
	h2 {
		margin: 0;
		font-size: 1.02rem;
		font-weight: 650;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	h3 {
		margin: 0 0 10px;
		font-size: 0.74rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--s-text-3);
	}
	section {
		border-top: 1px solid var(--s-border);
		padding-top: 12px;
	}
	.tools {
		display: flex;
		gap: 4px;
	}
	.tools button {
		width: 30px;
		height: 30px;
		display: grid;
		place-items: center;
		border-radius: 8px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text-2);
		cursor: pointer;
		font-size: 15px;
	}
	.tools button:hover {
		color: var(--ion-color-primary);
		border-color: var(--ion-color-primary);
	}
	.tools button.danger:hover {
		color: var(--ion-color-danger);
		border-color: var(--ion-color-danger);
	}
	.about summary {
		cursor: pointer;
		list-style: none;
		display: flex;
		gap: 6px;
		align-items: flex-start;
		font-size: 0.8rem;
		color: var(--s-text-2);
	}
	.about summary::-webkit-details-marker {
		display: none;
	}
	.about summary ion-icon {
		flex: none;
		margin-top: 2px;
		color: var(--s-text-3);
	}
	.about[open] summary {
		display: none;
	}
	.about p {
		margin: 0;
		font-size: 0.8rem;
		color: var(--s-text-2);
		white-space: pre-line;
	}
	.small {
		font-size: 0.78rem;
		margin: 0;
	}
	.bindable {
		margin-top: 10px;
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 10px;
	}
	.f {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.f span {
		font-size: 0.76rem;
		color: var(--s-text-2);
		font-weight: 600;
	}
	.f input {
		font: inherit;
		font-size: 0.86rem;
		padding: 7px 10px;
		border-radius: 8px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text);
		min-width: 0;
		width: 100%;
		box-sizing: border-box;
	}
	.f input.bad {
		border-color: var(--ion-color-danger);
	}
	.err {
		color: var(--ion-color-danger);
		font-size: 0.74rem;
	}
	.issues {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.issues li {
		display: flex;
		gap: 8px;
		align-items: flex-start;
		font-size: 0.8rem;
		padding: 7px 10px;
		border-radius: 8px;
		border: 1px solid;
	}
	.issues li.error {
		background: rgba(var(--ion-color-danger-rgb), 0.07);
		border-color: rgba(var(--ion-color-danger-rgb), 0.3);
	}
	.issues li.warning {
		background: rgba(var(--ion-color-warning-rgb), 0.08);
		border-color: rgba(var(--ion-color-warning-rgb), 0.35);
	}
	.issues ion-icon {
		flex: none;
		margin-top: 1px;
		font-size: 15px;
	}
	.issues .error ion-icon {
		color: var(--ion-color-danger);
	}
	.issues .warning ion-icon {
		color: var(--ion-color-warning);
	}
	.run {
		border: 1px solid var(--s-border);
		border-radius: 10px;
		padding: 10px 12px;
		background: var(--s-surface-2);
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 0.82rem;
	}
	.run-error {
		margin: 0;
		font-size: 0.8rem;
		color: var(--ion-color-danger);
		overflow-wrap: anywhere;
	}
	.kv-title {
		font-size: 0.7rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--s-text-3);
	}
	.kv {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 3px 10px;
		margin: 0;
		font-size: 0.78rem;
	}
	.kv dt {
		color: var(--s-text-2);
	}
	.kv dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.outs {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.outs li {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 0.8rem;
	}
	.view {
		margin-left: auto;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font: inherit;
		font-size: 0.76rem;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--ion-color-primary);
		border-radius: 999px;
		padding: 2px 10px;
		cursor: pointer;
	}
	.conns {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.conns button,
	.route button {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		text-align: left;
		font: inherit;
		font-size: 0.78rem;
		border: none;
		background: none;
		color: var(--s-text);
		padding: 5px 6px;
		border-radius: 6px;
		cursor: pointer;
		min-width: 0;
	}
	.conns button:hover,
	.route button:hover {
		background: var(--s-surface-2);
	}
	.conns code {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 0.74rem;
	}
	.conns ion-icon {
		flex: none;
		color: var(--s-text-3);
	}
	.k {
		flex: none;
		font-size: 0.6rem;
		font-weight: 700;
		text-transform: uppercase;
		padding: 1px 5px;
		border-radius: 4px;
		background: var(--s-surface-sunken);
		color: var(--s-text-2);
	}
	.k.k-binding {
		background: rgba(var(--ion-color-secondary-rgb), 0.14);
		color: var(--ion-color-secondary);
	}
	.route {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-wrap: wrap;
	}
	.route button {
		width: auto;
	}
	.route ion-icon {
		color: var(--s-text-3);
	}
	.plan {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.plan li {
		display: flex;
		gap: 8px;
		align-items: flex-start;
	}
	.stage {
		flex: none;
		width: 20px;
		height: 20px;
		border-radius: 50%;
		background: var(--s-surface-sunken);
		color: var(--s-text-2);
		font-size: 0.7rem;
		font-weight: 700;
		display: grid;
		place-items: center;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	.chip {
		font: inherit;
		font-family: var(--s-font-mono);
		font-size: 0.72rem;
		padding: 2px 8px;
		border-radius: 999px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text);
		cursor: pointer;
	}
	.chip:hover {
		border-color: var(--ion-color-primary);
	}
	.legend ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px 10px;
		font-size: 0.76rem;
		color: var(--s-text-2);
	}
	.legend li {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.lg {
		flex: none;
		width: 18px;
		height: 14px;
		display: inline-block;
		border: 1.5px solid var(--s-text-2);
	}
	.lg-event {
		width: 14px;
		border-radius: 50%;
		border-color: var(--c-trigger);
	}
	.lg-store {
		border-radius: 7px / 4px;
		border-color: var(--c-source);
	}
	.lg-task {
		border-radius: 4px;
		border-color: var(--c-analyser);
		border-left-width: 4px;
	}
	.lg-gateway {
		width: 11px;
		height: 11px;
		margin: 0 3px;
		transform: rotate(45deg);
		border-color: var(--c-condition);
	}
	.lg-end {
		width: 14px;
		border-radius: 50%;
		border-width: 3px;
		border-color: var(--c-sink);
	}
	.lg-line,
	.lg-dash,
	.lg-dot {
		height: 0;
		border-width: 2px 0 0;
	}
	.lg-dash {
		border-style: dashed;
		border-color: var(--ion-color-secondary);
	}
	.lg-dot {
		border-style: dotted;
	}
</style>
