<script lang="ts">
	import { onDestroy } from 'svelte';
	import { page } from '$app/state';
	import { downloadOutline, playOutline } from 'ionicons/icons';
	import { REQUEST_FIELDS } from '#lib/api/forms.js';
	import { downloadBlob } from '#lib/api/index.js';
	import DataTable from '#lib/components/DataTable.svelte';
	import LogTarget from '#lib/components/LogTarget.svelte';
	import RequireLog from '#lib/components/RequireLog.svelte';
	import RunStatus from '#lib/components/RunStatus.svelte';
	import SchemaForm from '#lib/components/SchemaForm.svelte';
	import { opts, type FieldHints } from '#lib/features/form/hints.js';
	import { buildBody, rawValues } from '#lib/features/form/values.js';
	import { countByCategory } from '#lib/features/mining/rules.js';
	import RuleGraph from '#lib/features/mining/RuleGraph.svelte';
	import { loadPrefill } from '#lib/features/prefill.js';
	import { fieldErrorsOf, TaskRun } from '#lib/features/run.svelte.js';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { toCsv } from '#lib/util/csv.js';
	import { formatDuration, formatNumber } from '#lib/util/format.js';
	import { toText } from '#lib/util/text.js';

	const specs = REQUEST_FIELDS.mining_run ?? [];
	const run = new TaskRun('mining_run');
	onDestroy(() => run.dispose());

	let values = $state(rawValues(specs));
	let parseErrors = $state<Record<string, string>>({});
	const errors = $derived({ ...fieldErrorsOf(run.error), ...parseErrors });

	const hints: FieldHints = {
		categories: { help: 'Which kinds of constraint to mine.' },
		grouping: {
			options: opts(['trace', 'Per trace'], ['window', 'Sliding window of positions'])
		},
		window_size: { showIf: (v) => v.grouping === 'window' },
		branching_policy: { showIf: (v) => !!v.branching_type && v.branching_type !== 'none' },
		branching_bound: { showIf: (v) => !!v.branching_type && v.branching_type !== 'none' },
		branching_approach: { showIf: (v) => !!v.branching_type && v.branching_type !== 'none' }
	};
	const primary = [
		'categories',
		'support_threshold',
		'confidence_threshold',
		'interest_threshold',
		'grouping',
		'window_size'
	];

	$effect(() => {
		void loadPrefill(page.url.searchParams.get('from')).then((p) => {
			if (!p?.endpoint.endsWith('/mining/run')) return;
			values = rawValues(specs, p.params);
			if (typeof p.params.log_name === 'string' && p.params.log_name !== logContext.log) {
				logContext.select(
					toText(p.params.storage_namespace, logContext.namespace),
					p.params.log_name
				);
			}
		});
	});

	async function submit() {
		const built = buildBody(specs, values, {
			log_name: logContext.log,
			storage_namespace: logContext.namespace
		});
		if (!built.ok) {
			parseErrors = built.errors;
			return;
		}
		parseErrors = {};
		await run.start({ body: built.body });
	}

	const COLUMN_ORDER = [
		'category',
		'template',
		'source',
		'target',
		'support',
		'confidence',
		'interest',
		'occurrences'
	];

	const mined = $derived(run.result?.kind === 'json' ? run.result.data.mined : null);
	const counts = $derived(countByCategory(mined ?? []));
	const columns = $derived.by(() => {
		const keys = new Set((mined ?? []).slice(0, 100).flatMap((r) => Object.keys(r)));
		return [
			...COLUMN_ORDER.filter((k) => keys.has(k)),
			...[...keys].filter((k) => !COLUMN_ORDER.includes(k))
		];
	});

	let shown = $state<string[]>([]); // categories filtered to; empty = all
	let search = $state('');
	let view = $state<'table' | 'graph'>('table');

	const filtered = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return (mined ?? []).filter(
			(r) =>
				(!shown.length || shown.includes(toText(r.category))) &&
				(!q ||
					['template', 'source', 'target'].some((k) => toText(r[k], '').toLowerCase().includes(q)))
		);
	});

	function toggle(cat: string) {
		shown = shown.includes(cat) ? shown.filter((c) => c !== cat) : [...shown, cat];
	}

	function exportCsv() {
		downloadBlob(
			new Blob([toCsv(filtered, columns)], { type: 'text/csv' }),
			`${logContext.log}_constraints.csv`
		);
	}
</script>

<div class="page">
	<div class="page-head">
		<div>
			<h1>Mining</h1>
			<p>Discover Declare constraints that the traces of a log satisfy.</p>
		</div>
		<LogTarget />
	</div>

	<RequireLog>
		<div class="card form">
			<SchemaForm
				{specs}
				bind:values
				{errors}
				{primary}
				{hints}
				moreLabel="Branching and other options"
			/>
			<div class="actions">
				<ion-button onclick={() => void submit()} disabled={run.busy}>
					<ion-icon slot="start" icon={playOutline}></ion-icon>Mine constraints
				</ion-button>
			</div>
			<RunStatus {run} label="Mining" />
		</div>

		{#if mined}
			<div class="card results">
				<div class="card-head">
					<h2>{formatNumber(mined.length)} constraints</h2>
					<span class="sub">
						{run.result?.kind === 'json' ? formatDuration(run.result.data.time) : ''}
					</span>
				</div>

				{#if mined.length}
					<div class="toolbar">
						<div class="cats" role="group" aria-label="Filter by category">
							{#each Object.entries(counts) as [cat, n] (cat)}
								<button
									type="button"
									class={['cat', { on: shown.includes(cat) }]}
									aria-pressed={shown.includes(cat)}
									onclick={() => toggle(cat)}
								>
									{cat} <span class="n">{n}</span>
								</button>
							{/each}
						</div>
						<input
							class="search"
							type="search"
							placeholder="Search activity or template"
							aria-label="Search constraints"
							bind:value={search}
						/>
						<ion-segment
							value={view}
							onionChange={(e: Event) =>
								(view = (e as CustomEvent<{ value: 'table' | 'graph' }>).detail.value)}
						>
							<ion-segment-button value="table"><ion-label>Table</ion-label></ion-segment-button>
							<ion-segment-button value="graph"><ion-label>Graph</ion-label></ion-segment-button>
						</ion-segment>
						<ion-button size="small" fill="outline" onclick={exportCsv} disabled={!filtered.length}>
							<ion-icon slot="start" icon={downloadOutline}></ion-icon>CSV
						</ion-button>
					</div>
					{#if filtered.length !== mined.length}
						<p class="faint count">{formatNumber(filtered.length)} shown</p>
					{/if}

					{#if view === 'table'}
						<DataTable rows={filtered} {columns} />
					{:else}
						<RuleGraph rows={filtered} />
					{/if}
				{:else}
					<div class="empty">No constraint meets the thresholds.</div>
				{/if}
			</div>
		{/if}
	</RequireLog>
</div>

<style>
	.form {
		display: flex;
		flex-direction: column;
		gap: 14px;
		margin-bottom: 16px;
	}
	.actions {
		display: flex;
		gap: 10px;
	}
	.toolbar {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		align-items: center;
		margin-bottom: 12px;
	}
	.cats {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		flex: 1;
	}
	.cat {
		font: inherit;
		font-size: 0.82rem;
		padding: 4px 12px;
		border-radius: 999px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text);
		cursor: pointer;
		text-transform: capitalize;
	}
	.cat.on {
		border-color: var(--ion-color-primary);
		background: rgba(var(--ion-color-primary-rgb), 0.12);
		color: var(--ion-color-primary);
		font-weight: 600;
	}
	.n {
		color: var(--s-text-3);
		margin-left: 4px;
	}
	.search {
		font: inherit;
		font-size: 0.85rem;
		padding: 6px 12px;
		border-radius: 8px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text);
		width: 240px;
	}
	ion-segment {
		width: 200px;
	}
	.count {
		margin: -4px 0 8px;
		font-size: 0.82rem;
	}
</style>
