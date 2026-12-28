<script lang="ts">
	import { toText } from '#lib/util/text.js';
	import { onDestroy, untrack } from 'svelte';
	import { page } from '$app/state';
	import {
		alertCircleOutline,
		cloudDownloadOutline,
		cloudUploadOutline,
		documentTextOutline,
		layersOutline,
		openOutline,
		sparklesOutline,
		warningOutline
	} from 'ionicons/icons';
	import { downloadBlob, runTask, type Schema } from '#lib/api/index.js';
	import { REQUEST_SCHEMAS } from '#lib/api/schemas.js';
	import RunStatus from '#lib/components/RunStatus.svelte';
	import StatTile from '#lib/components/StatTile.svelte';
	import type { FieldHints } from '#lib/components/schema/hints.js';
	import SchemaFields from '#lib/components/schema/SchemaFields.svelte';
	import { prune, type JsonSchema } from '#lib/features/form/jsonschema.js';
	import { metadata } from '#lib/features/logs/metadata.svelte.js';
	import { loadPrefill } from '#lib/features/prefill.js';
	import { fieldErrorsOf, runQuiet, TaskRun } from '#lib/features/run.svelte.js';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { notify } from '#lib/stores/notify.js';
	import { formatDateTime, formatDuration, formatNumber } from '#lib/util/format.js';

	type Obj = Record<string, unknown>;
	type Mode = 'reference' | 'specification';

	const GEN = (REQUEST_SCHEMAS.generation_run ?? {}) as JsonSchema;
	const DEFS = GEN.$defs ?? {};

	const run = new TaskRun('generation_run');
	onDestroy(() => run.dispose());

	// ---- The request, by section ----
	let mode = $state<Mode>(logContext.log ? 'reference' : 'specification');
	let config = $state<Obj>({ log_name: '', storage_namespace: logContext.namespace || 'siesta' });
	let reference = $state<Obj>({
		log_name: logContext.log,
		storage_namespace: logContext.namespace
	});
	let specification = $state<Obj>({});
	let parseError = $state<string | null>(null);

	const namespaces = $derived(logContext.namespaces.map((n) => n.name));
	const logsOf = (ns: unknown) =>
		logContext.namespaces.find((n) => n.name === (ns || 'siesta'))?.logs ?? [];

	const logName = $derived(toText(config.log_name).trim());
	const nameError = $derived(
		logName && !/^[\w.-]+$/.test(logName) ? 'Use letters, digits, "_", "-" and "."' : null
	);
	const exists = $derived(!!logName && logsOf(config.storage_namespace).includes(logName));

	// A name for the new log, from the reference: orders -> orders_synthetic.
	$effect(() => {
		const ref = toText(reference.log_name);
		untrack(() => {
			if (
				mode === 'reference' &&
				ref &&
				(!config.log_name || toText(config.log_name).endsWith('_synthetic'))
			)
				config = { ...config, log_name: `${ref}_synthetic` };
		});
	});

	const withReference = $derived(mode === 'reference');
	const engine = $derived(toText(config.engine, 'auto'));
	const effectiveEngine = $derived(
		engine === 'auto' ? (withReference ? 'markov' : 'process_tree') : engine
	);

	// Activity names for the constraints: the reference's alphabet, or the specification's.
	const refMeta = $derived(
		withReference && reference.log_name
			? metadata.get(toText(reference.storage_namespace) || 'siesta', toText(reference.log_name))
			: undefined
	);
	const activityNames = $derived(
		withReference
			? (refMeta?.data?.activity_alphabet ?? [])
			: Array.isArray(specification.activities)
				? (specification.activities as string[])
				: []
	);
	const constraintsCount = $derived(
		Array.isArray(config.constraints) ? config.constraints.length : 0
	);
	$effect(() => {
		// Load the reference's activities once constraints are being written.
		if (constraintsCount && withReference && reference.log_name) {
			const ns = toText(reference.storage_namespace) || 'siesta';
			const log = toText(reference.log_name);
			if (logsOf(ns).includes(log)) untrack(() => void metadata.ensure(ns, log));
		}
	});

	const errors = $derived(fieldErrorsOf(run.error));

	const targetHints: FieldHints = $derived({
		log_name: { label: 'New log name', placeholder: 'e.g. orders_synthetic', suggestions: [] },
		storage_namespace: { suggestions: namespaces },
		seed: { placeholder: 'random', help: 'Repeat a seed to generate the same log again.' },
		index: { label: 'Index it at once', help: 'Otherwise the file waits like an uploaded file.' }
	});

	const referenceHints: FieldHints = $derived({
		'reference.log_name': {
			label: 'Reference log',
			suggestions: logsOf(reference.storage_namespace)
		},
		'reference.storage_namespace': { suggestions: namespaces },
		'reference.batches': { showIf: (v: Obj) => v.source === 'uploaded' },
		'reference.field_mappings': {
			showIf: (v: Obj) => v.source === 'uploaded',
			mono: true,
			rows: 4,
			placeholder: '{"csv": {"trace_id": "case", "activity": "event", "start_timestamp": "time"}}'
		},
		'reference.composite_separator': { showIf: (v: Obj) => v.source === 'uploaded' }
	});

	const specHints: FieldHints = {
		'specification.activities': { wide: true, placeholder: 'register, approve, reject, notify' },
		'specification.process_tree': {
			mono: true,
			rows: 2,
			wide: true,
			placeholder: "->('register', X('approve', 'reject'), 'notify')"
		}
	};

	const engineOptions = $derived(
		withReference
			? [
					{ value: 'auto', label: 'Auto (Markov chain)' },
					{ value: 'markov', label: 'Markov chain' },
					{ value: 'process_tree', label: 'Process tree (Inductive Miner)' },
					{ value: 'variants', label: 'Resample variants' }
				]
			: [
					{ value: 'auto', label: 'Auto (process tree)' },
					{ value: 'process_tree', label: 'Process tree' }
				]
	);

	const flowHints: FieldHints = $derived({
		engine: { options: engineOptions },
		markov_order: { showIf: () => effectiveEngine === 'markov' },
		noise_threshold: { showIf: () => effectiveEngine === 'process_tree' && withReference },
		include_reference: { showIf: () => withReference },
		count_reference: { showIf: (v: Obj) => withReference && v.include_reference === true },
		variant_distribution: { showIf: (v: Obj) => v.num_variants !== undefined },
		variant_skew: {
			showIf: (v: Obj) => v.num_variants !== undefined && v.variant_distribution === 'zipf'
		},
		num_activities: {
			help: withReference
				? 'Keep only the most frequent activities of the reference.'
				: 'Number of generated activities, when no names are given (default 10).'
		}
	});

	const UNARY = ['init', 'end', 'existence', 'absence', 'exactly'];
	const COUNTED = ['existence', 'absence', 'exactly'];
	const constraintHints: FieldHints = $derived({
		'constraints.*.source': { suggestions: activityNames },
		'constraints.*.target': {
			suggestions: activityNames,
			showIf: (v: Obj) => !UNARY.includes(toText(v.template))
		},
		'constraints.*.n': { showIf: (v: Obj) => COUNTED.includes(toText(v.template)) }
	});

	const ts = (v: Obj) => toText(v.mode, 'auto');
	const tsMode = (v: Obj) => (ts(v) === 'auto' ? (withReference ? 'empirical' : 'range') : ts(v));
	const timestampHints: FieldHints = $derived({
		'timestamps.min_duration': { showIf: (v: Obj) => tsMode(v) === 'range' },
		'timestamps.max_duration': { showIf: (v: Obj) => tsMode(v) === 'range' },
		'timestamps.trace_duration': { showIf: (v: Obj) => tsMode(v) === 'normalized' },
		'timestamps.step': { showIf: (v: Obj) => tsMode(v) === 'fixed' },
		'timestamps.start_time': {
			placeholder: withReference ? "the reference's start" : 'start of today (UTC)'
		},
		'timestamps.end_time': { placeholder: 'e.g. 2025-12-31T00:00:00' },
		'timestamps.mean_interarrival': {
			showIf: (v: Obj) => {
				const a = toText(v.arrival, 'auto');
				return a === 'poisson' || (a === 'auto' && !withReference);
			}
		}
	});

	const attributeHints: FieldHints = $derived({
		keep_attributes: { showIf: () => withReference, placeholder: 'all learnt attributes' },
		anonymize: { showIf: () => withReference },
		evaluate: { showIf: () => withReference }
	});

	let timestamps = $state<Obj | undefined>(undefined);

	// ---- Prefill from an earlier run (?from=<pid>) ----
	$effect(() => {
		void loadPrefill(page.url.searchParams.get('from')).then((p) => {
			if (!p?.endpoint.endsWith('/generation/run')) return;
			const { reference: ref, specification: spec, timestamps: t, ...rest } = p.params as Obj;
			config = rest;
			timestamps = t as Obj | undefined;
			if (ref && typeof ref === 'object') {
				mode = 'reference';
				reference = ref as Obj;
			} else {
				mode = 'specification';
				specification = (spec as Obj) ?? {};
			}
		});
	});

	function body(): Obj | null {
		if (!logName) {
			parseError = 'Name the new log.';
			return null;
		}
		if (nameError) {
			parseError = nameError;
			return null;
		}
		if (withReference && !reference.log_name) {
			parseError = 'Choose the reference log to learn from.';
			return null;
		}
		parseError = null;
		const out: Obj = { ...config, log_name: logName };
		if (withReference) out.reference = reference;
		else out.specification = specification;
		if (timestamps) out.timestamps = timestamps;
		// An engine that needs a reference does not apply to a specification.
		if (!withReference && (out.engine === 'markov' || out.engine === 'variants')) delete out.engine;
		return prune(out) as Obj;
	}

	async function submit() {
		const b = body();
		if (!b) return;
		if (exists && b.overwrite !== true) {
			parseError = `Log ${logName} exists. Turn on “Overwrite” to replace it, or choose another name.`;
			return;
		}
		const res = await run.start({ body: b as Schema<'GenerationConfig'> });
		if (res?.kind === 'json' && res.data.indexed) void logContext.refresh();
	}

	// ---- Result ----
	const result = $derived(run.result?.kind === 'json' ? run.result.data : null);
	let indexing = $state(false);
	let indexed = $state(false);
	let downloading = $state(false);
	$effect(() => {
		void result;
		indexed = false;
	});

	async function download() {
		if (!result) return;
		downloading = true;
		try {
			const r = await runQuiet('generation_download', {
				query: {
					log_name: result.log_name,
					storage_namespace: result.storage_namespace,
					batch: result.batch
				}
			});
			const blob =
				r.kind === 'file'
					? r.blob
					: new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' });
			downloadBlob(blob, (r.kind === 'file' && r.filename) || result.batch);
		} catch (e) {
			notify.error(e, 'Download failed');
		} finally {
			downloading = false;
		}
	}

	async function indexNow() {
		if (!result) return;
		indexing = true;
		try {
			await runTask('indexing_run', { body: result.index_config });
			indexed = true;
			notify.success(`Indexed ${result.log_name}.`);
			await logContext.refresh();
		} catch (e) {
			notify.error(e, 'Indexing failed');
		} finally {
			indexing = false;
		}
	}

	function useLog() {
		if (!result) return;
		logContext.select(result.storage_namespace, result.log_name);
		notify.info(`Working on ${result.log_name}.`);
	}

	const EVALUATION: Record<string, { label: string; help: string; better: 'low' | 'high' }> = {
		activity_jsd: {
			label: 'Activity frequencies',
			help: 'Jensen-Shannon divergence of activity frequencies; 0 = identical',
			better: 'low'
		},
		directly_follows_jsd: {
			label: 'Directly-follows frequencies',
			help: 'Jensen-Shannon divergence of directly-follows frequencies; 0 = identical',
			better: 'low'
		},
		trace_length_ks: {
			label: 'Trace lengths',
			help: 'Kolmogorov-Smirnov distance of trace lengths; 0 = identical',
			better: 'low'
		},
		duration_ks: {
			label: 'Trace durations',
			help: 'Kolmogorov-Smirnov distance of trace durations; 0 = identical',
			better: 'low'
		},
		variant_novelty: {
			label: 'New variants',
			help: 'Share of the new traces whose variant is not in the reference',
			better: 'high'
		},
		variant_coverage: {
			label: 'Variant coverage',
			help: 'Share of the reference variants that the new traces reproduce',
			better: 'high'
		}
	};
	const evaluation = $derived(
		Object.entries(result?.evaluation ?? {}).filter(([, v]) => typeof v === 'number') as [
			string,
			number
		][]
	);
	const isRate = (k: string) => k.startsWith('variant_');
	const tone = (k: string, v: number) => {
		const better = EVALUATION[k]?.better ?? 'low';
		const good = better === 'low' ? v <= 0.1 : v >= 0.5;
		const bad = better === 'low' ? v > 0.3 : false;
		return good ? 'good' : bad ? 'bad' : 'mid';
	};
	const attributes = $derived(Object.entries(result?.attributes ?? {}));
</script>

<div class="page">
	<div class="page-head">
		<div>
			<h1>Generation</h1>
			<p>Synthesize an event log, learnt from a log or built from a specification.</p>
		</div>
	</div>

	<div class="layout">
		<div class="form">
			<section class="card">
				<div class="card-head">
					<h2>New log</h2>
					<span class="sub">The generated file is stored as an upload of this log</span>
				</div>
				<SchemaFields
					schema={GEN}
					bind:value={config}
					only={['log_name', 'storage_namespace', 'output_format', 'seed', 'index', 'overwrite']}
					hints={targetHints}
					errors={{ ...errors, ...(nameError ? { log_name: nameError } : {}) }}
				/>
				{#if exists}
					<div class={['banner', config.overwrite === true ? 'danger' : 'warning']}>
						<ion-icon icon={warningOutline} aria-hidden="true"></ion-icon>
						<div>
							{#if config.overwrite === true}
								Log <b>{logName}</b> exists and will be <b>deleted</b> first, with everything stored for
								it.
							{:else}
								Log <b>{logName}</b> exists. Generation refuses an existing log unless “Overwrite” is
								on.
							{/if}
						</div>
					</div>
				{/if}
			</section>

			<section class="card">
				<div class="card-head">
					<h2>Source</h2>
					<ion-segment
						value={mode}
						onionChange={(e: Event) => (mode = (e as CustomEvent<{ value: Mode }>).detail.value)}
					>
						<ion-segment-button value="reference">
							<ion-label>Learn from a log</ion-label>
						</ion-segment-button>
						<ion-segment-button value="specification">
							<ion-label>From a specification</ion-label>
						</ion-segment-button>
					</ion-segment>
				</div>
				{#if withReference}
					<p class="lead muted">
						The activities, their order, the time between them and the attributes are learnt from
						the reference: an indexed log, or the uploaded files of one.
					</p>
					<SchemaFields
						schema={DEFS.ReferenceSource ?? {}}
						root={GEN}
						bind:value={reference}
						path="reference"
						hints={referenceHints}
						{errors}
					/>
				{:else}
					<p class="lead muted">
						Name the activities (or only their number) and give a process tree, or let a random one
						be drawn with the weights below.
					</p>
					<SchemaFields
						schema={DEFS.Specification ?? {}}
						root={GEN}
						bind:value={specification}
						path="specification"
						hints={specHints}
						{errors}
					/>
				{/if}
			</section>

			<section class="card">
				<div class="card-head"><h2>Control flow and size</h2></div>
				<SchemaFields
					schema={GEN}
					bind:value={config}
					only={[
						'engine',
						'markov_order',
						'noise_threshold',
						'num_traces',
						'num_variants',
						'variant_distribution',
						'variant_skew',
						'num_activities',
						'min_trace_length',
						'max_trace_length',
						'max_attempts',
						'include_reference',
						'count_reference'
					]}
					hints={flowHints}
					{errors}
				/>
				<div class="sub-section">
					<SchemaFields
						schema={GEN}
						bind:value={config}
						only={['constraints']}
						hints={constraintHints}
						{errors}
					/>
				</div>
			</section>

			<section class="card">
				<div class="card-head"><h2>Timestamps</h2></div>
				<SchemaFields
					schema={DEFS.TimestampConfig ?? {}}
					root={GEN}
					bind:value={timestamps}
					path="timestamps"
					hints={timestampHints}
					{errors}
				/>
			</section>

			<section class="card">
				<div class="card-head">
					<h2>Attributes and output</h2>
					<span class="sub">
						{withReference
							? 'Learnt attributes are kept; entries override or add'
							: 'Attributes of the events or traces'}
					</span>
				</div>
				<SchemaFields
					schema={GEN}
					bind:value={config}
					only={['attributes', 'keep_attributes', 'trace_id_prefix', 'anonymize', 'evaluate']}
					hints={attributeHints}
					{errors}
				/>
			</section>

			<div class="card run">
				{#if parseError}
					<div class="banner danger" role="alert">
						<ion-icon icon={alertCircleOutline} aria-hidden="true"></ion-icon>
						<div>{parseError}</div>
					</div>
				{/if}
				<div class="actions">
					<ion-button onclick={() => void submit()} disabled={run.busy}>
						<ion-icon slot="start" icon={sparklesOutline}></ion-icon>Generate log
					</ion-button>
					<span class="faint summary">
						{formatNumber(Number(config.num_traces ?? 1000))} traces ·
						{withReference
							? `learnt from ${toText(reference.log_name) || '…'}`
							: 'from a specification'} ·
						{effectiveEngine.replace('_', ' ')}
					</span>
				</div>
				<RunStatus {run} label="Generation" />
			</div>
		</div>

		{#if result}
			<aside class="result">
				<div class="card">
					<div class="card-head">
						<h2>{result.log_name}</h2>
						<span class="sub">{formatDuration(result.time)}</span>
					</div>
					<p class="muted msg">{result.message}</p>
					<div class="tiles">
						<StatTile label="Traces" value={formatNumber(result.traces)}>
							{formatNumber(result.new_traces)} new{#if result.reference_traces}
								· {formatNumber(result.reference_traces)} from the reference{/if}
						</StatTile>
						<StatTile label="Events" value={formatNumber(result.events)} />
						<StatTile label="Variants" value={formatNumber(result.variants)} />
						<StatTile label="Activities" value={formatNumber(result.activities)} />
					</div>
					<dl class="facts">
						<div>
							<dt>Engine</dt>
							<dd>{result.engine.replace('_', ' ')}</dd>
						</div>
						<div>
							<dt>Seed</dt>
							<dd>
								<code>{result.seed}</code>
								<button
									type="button"
									class="link"
									onclick={() => (config = { ...config, seed: result.seed })}
									title="Generate the same log again with this seed"
								>
									reuse
								</button>
							</dd>
						</div>
						<div>
							<dt>File</dt>
							<dd><code>{result.batch}</code></dd>
						</div>
						<div>
							<dt>Time span</dt>
							<dd>
								{formatDateTime(result.first_timestamp)} – {formatDateTime(result.last_timestamp)}
							</dd>
						</div>
					</dl>
					<div class="actions wrap">
						<ion-button
							size="small"
							fill="outline"
							onclick={() => void download()}
							disabled={downloading}
						>
							<ion-icon slot="start" icon={cloudDownloadOutline}></ion-icon>Download
							{result.output_format.toUpperCase()}
						</ion-button>
						{#if result.indexed || indexed}
							<ion-button size="small" fill="outline" onclick={useLog}>
								<ion-icon slot="start" icon={layersOutline}></ion-icon>Work on this log
							</ion-button>
							<ion-button
								size="small"
								fill="clear"
								href="/logs/{encodeURIComponent(result.storage_namespace)}/{encodeURIComponent(
									result.log_name
								)}"
							>
								<ion-icon slot="start" icon={openOutline}></ion-icon>Open
							</ion-button>
						{:else}
							<ion-button size="small" onclick={() => void indexNow()} disabled={indexing}>
								<ion-icon slot="start" icon={cloudUploadOutline}></ion-icon>
								{indexing ? 'Indexing…' : 'Index now'}
							</ion-button>
						{/if}
					</div>
				</div>

				{#if result.warnings.length}
					<div class="banner warning">
						<ion-icon icon={warningOutline} aria-hidden="true"></ion-icon>
						<div>
							<b>Not every setting could be met exactly</b>
							<ul>
								{#each result.warnings as w, i (i)}<li>{w}</li>{/each}
							</ul>
						</div>
					</div>
				{/if}

				{#if evaluation.length}
					<div class="card">
						<div class="card-head">
							<h2>Closeness to the reference</h2>
						</div>
						<ul class="eval">
							{#each evaluation as [k, v] (k)}
								<li title={EVALUATION[k]?.help ?? k}>
									<span class="eval-label">{EVALUATION[k]?.label ?? k}</span>
									<span class="bar">
										<span
											class={['fill', tone(k, v)]}
											style:width="{Math.min(100, Math.max(2, v * 100))}%"
										></span>
									</span>
									<span class="eval-value">
										{isRate(k) ? `${(v * 100).toFixed(0)}%` : v.toFixed(3)}
									</span>
								</li>
							{/each}
						</ul>
						<p class="faint note">
							Divergences and distances: 0 means identical. Hover a row for its definition.
						</p>
					</div>
				{/if}

				{#if attributes.length}
					<div class="card">
						<div class="card-head">
							<h2>Attributes</h2>
							<span class="sub">distinct values</span>
						</div>
						<div class="attrs">
							{#each attributes as [name, n] (name)}
								<span class="attr"><code>{name}</code> <b>{formatNumber(n)}</b></span>
							{/each}
						</div>
					</div>
				{/if}

				{#if result.process_tree}
					<div class="card">
						<div class="card-head">
							<h2>Process tree</h2>
							<ion-icon icon={documentTextOutline} class="faint" aria-hidden="true"></ion-icon>
						</div>
						<pre class="tree">{result.process_tree}</pre>
					</div>
				{/if}
			</aside>
		{/if}
	</div>
</div>

<style>
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 16px;
		align-items: start;
	}
	.layout:has(.result) {
		grid-template-columns: minmax(0, 1.5fr) minmax(320px, 1fr);
	}
	@media (max-width: 1100px) {
		.layout:has(.result) {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	.form,
	.result {
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-width: 0;
	}
	.result {
		position: sticky;
		top: 16px;
	}
	.card-head {
		flex-wrap: wrap;
	}
	.lead {
		margin: -4px 0 14px;
		font-size: 0.86rem;
	}
	ion-segment {
		width: auto;
		min-width: 320px;
	}
	.sub-section {
		margin-top: 16px;
		padding-top: 14px;
		border-top: 1px dashed var(--s-border);
	}
	.banner {
		margin: 14px 0 0;
	}
	.run .banner {
		margin: 0 0 12px;
	}
	.banner ul {
		margin: 4px 0 0;
		padding-left: 18px;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-bottom: 8px;
	}
	.actions.wrap {
		flex-wrap: wrap;
		gap: 6px;
		margin: 14px 0 0;
	}
	.summary {
		font-size: 0.84rem;
	}
	.msg {
		margin: -6px 0 12px;
		font-size: 0.86rem;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 10px;
	}
	.tiles :global(.tile) {
		box-shadow: none;
		background: var(--s-surface-2);
	}
	.facts {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 10px 16px;
		margin: 14px 0 0;
		font-size: 0.85rem;
	}
	.facts dt {
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--s-text-3);
	}
	.facts dd {
		margin: 2px 0 0;
		overflow-wrap: anywhere;
	}
	.link {
		font: inherit;
		font-size: 0.78rem;
		background: none;
		border: none;
		color: var(--ion-color-primary);
		cursor: pointer;
		padding: 0 4px;
	}
	.eval {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.eval li {
		display: grid;
		grid-template-columns: 11rem 1fr 3.5rem;
		align-items: center;
		gap: 10px;
		font-size: 0.85rem;
		cursor: help;
	}
	.bar {
		height: 8px;
		border-radius: 4px;
		background: var(--s-surface-sunken);
		overflow: hidden;
	}
	.fill {
		display: block;
		height: 100%;
		border-radius: 4px;
		background: var(--viz-neutral);
	}
	.fill.good {
		background: var(--viz-good);
	}
	.fill.bad {
		background: var(--viz-critical);
	}
	.eval-value {
		text-align: right;
		font-variant-numeric: tabular-nums;
		font-weight: 600;
	}
	.note {
		margin: 12px 0 0;
		font-size: 0.76rem;
	}
	.attrs {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.attr {
		padding: 4px 10px;
		border-radius: 999px;
		background: var(--s-surface-2);
		border: 1px solid var(--s-border);
		font-size: 0.8rem;
	}
	.tree {
		margin: 0;
		padding: 12px;
		border-radius: 10px;
		background: var(--s-surface-sunken);
		font-family: var(--s-font-mono);
		font-size: 0.78rem;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		max-height: 260px;
		overflow: auto;
	}
</style>
