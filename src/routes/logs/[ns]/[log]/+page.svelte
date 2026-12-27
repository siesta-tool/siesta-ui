<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import {
		arrowBack,
		checkmarkOutline,
		gitNetworkOutline,
		playOutline,
		refreshOutline,
		searchOutline,
		trashOutline
	} from 'ionicons/icons';
	import { api, unwrap, type Schema } from '#lib/api/index.js';
	import DataTable from '#lib/components/DataTable.svelte';
	import RunStatus from '#lib/components/RunStatus.svelte';
	import StatTile from '#lib/components/StatTile.svelte';
	import { metadata } from '#lib/features/logs/metadata.svelte.js';
	import { runQuiet, TaskRun } from '#lib/features/run.svelte.js';
	import { confirmByName } from '#lib/stores/confirm.js';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { notify } from '#lib/stores/notify.js';
	import { formatDateTime, formatNumber } from '#lib/util/format.js';
	import { toText } from '#lib/util/text.js';
	import type { PageProps } from './$types';

	let { params }: PageProps = $props();
	const ns = $derived(params.ns);
	const log = $derived(params.log);

	const meta = $derived(metadata.get(ns, log));
	const data = $derived(meta?.data ?? null);
	const isCurrent = $derived(logContext.namespace === ns && logContext.log === log);
	const known = $derived(
		!logContext.loaded || logContext.namespaces.some((n) => n.name === ns && n.logs.includes(log))
	);

	let tables = $state<string[]>([]);
	let batches = $state<Schema<'PendingBatch'>[]>([]);
	let tablesError = $state<string | null>(null);

	async function loadTables() {
		tablesError = null;
		try {
			const res = await unwrap(
				api.GET('/manager/tables', { params: { query: { log_name: log, storage_namespace: ns } } })
			);
			tables = res.tables;
		} catch (e) {
			tables = [];
			tablesError = e instanceof Error ? e.message : String(e);
		}
		try {
			const res = await unwrap(
				api.GET('/indexing/batches', {
					params: { query: { log_name: log, storage_namespace: ns } }
				})
			);
			batches = res.batches;
		} catch {
			batches = [];
		}
	}

	$effect(() => {
		const n = ns;
		const l = log;
		untrack(() => {
			void metadata.ensure(n, l);
			void loadTables();
			query.reset();
			showPairs = false;
		});
	});

	// ---- SQL console ----
	const query = new TaskRun('manager_query');
	onDestroy(() => query.dispose());
	let sql = $state('SHOW TABLES');
	let rowLimit = $state('1000');

	async function runSql() {
		if (!sql.trim()) return;
		const limit = Number(rowLimit);
		await query.start({
			body: {
				log_name: log,
				storage_namespace: ns,
				sql: sql.trim(),
				...(Number.isInteger(limit) && limit > 0 ? { row_limit: limit } : {})
			}
		});
	}

	function useTable(t: string) {
		sql = `SELECT * FROM ${t} LIMIT 100`;
		void runSql();
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
			e.preventDefault();
			void runSql();
		}
	}

	const sqlResult = $derived(query.result?.kind === 'json' ? query.result.data : null);
	const sqlRows = $derived(
		(sqlResult?.rows ?? []).map((r) =>
			Object.fromEntries(
				Object.entries(r).map(([k, v]) => [
					k,
					v !== null && typeof v === 'object' ? JSON.stringify(v) : v
				])
			)
		)
	);

	// ---- Activity pairs ----
	let showPairs = $state(false);
	function loadPairs() {
		showPairs = true;
		void metadata.ensure(ns, log, { pairs: true });
	}

	// ---- Delete ----
	let deleting = $state(false);
	async function deleteLog() {
		const ok = await confirmByName({
			header: `Delete ${log}?`,
			message: `This deletes the log ${log} of namespace ${ns}: its indexes, mined constraints and waiting files. It cannot be undone.`,
			name: log,
			action: 'Delete log'
		});
		if (!ok) return;
		deleting = true;
		try {
			await runQuiet('manager_delete_log', { query: { log_name: log, storage_namespace: ns } });
			notify.success(`Deleted ${log}`);
			metadata.invalidate(ns, log);
			await logContext.refresh();
			void goto('/logs');
		} catch (e) {
			notify.error(e, `Could not delete ${log}`);
		} finally {
			deleting = false;
		}
	}
</script>

<div class="page">
	<a class="back" href="/logs"><ion-icon icon={arrowBack}></ion-icon> Logs</a>
	<div class="page-head">
		<div>
			<h1>{log}</h1>
			<p>
				Namespace <b>{ns}</b>{#if !known}
					· <span class="warn">not in the list of indexed logs</span>{/if}
			</p>
		</div>
		<div class="head-actions">
			{#if isCurrent}
				<span class="current">
					<ion-icon icon={checkmarkOutline} aria-hidden="true"></ion-icon> Current log
				</span>
			{:else}
				<ion-button fill="outline" onclick={() => logContext.select(ns, log)}>
					Work on this log
				</ion-button>
			{/if}
			<ion-button fill="outline" href="/querying" onclick={() => logContext.select(ns, log)}>
				<ion-icon slot="start" icon={searchOutline}></ion-icon>Query
			</ion-button>
			<ion-button fill="outline" href="/mining" onclick={() => logContext.select(ns, log)}>
				<ion-icon slot="start" icon={gitNetworkOutline}></ion-icon>Mine
			</ion-button>
			<ion-button
				color="danger"
				fill="outline"
				disabled={deleting}
				onclick={() => void deleteLog()}
			>
				<ion-icon slot="start" icon={trashOutline}></ion-icon>Delete log
			</ion-button>
		</div>
	</div>

	{#if meta?.error}
		<div class="banner danger">Could not load the log's metadata: {meta.error}</div>
	{/if}

	<div class="grid cols-4 tiles">
		<StatTile label="Traces" value={data ? formatNumber(data.trace_count) : '…'} />
		<StatTile label="Events" value={data ? formatNumber(data.event_count) : '…'} />
		<StatTile label="Activity pairs" value={data ? formatNumber(data.pair_count) : '…'} />
		<StatTile
			label="Mined up to"
			value={data
				? data.last_mined_timestamp
					? formatDateTime(data.last_mined_timestamp)
					: 'Not mined'
				: '…'}
		/>
	</div>

	<div class="layout">
		<div class="col">
			<div class="card">
				<div class="card-head">
					<h2>Contents</h2>
					<ion-button
						size="small"
						fill="clear"
						title="Reload"
						disabled={meta?.loading}
						onclick={() => void metadata.load(ns, log, { pairs: showPairs })}
					>
						{#if meta?.loading}<ion-spinner name="crescent"></ion-spinner>{:else}<ion-icon
								slot="icon-only"
								icon={refreshOutline}
							></ion-icon>{/if}
					</ion-button>
				</div>
				<dl class="kv">
					<dt>First event</dt>
					<dd>{data?.first_timestamp ? formatDateTime(data.first_timestamp) : '–'}</dd>
					<dt>Last event</dt>
					<dd>{data?.last_timestamp ? formatDateTime(data.last_timestamp) : '–'}</dd>
					<dt>Waiting files</dt>
					<dd>
						{batches.length}
						{#if batches.length}<a href="/indexing">index them</a>{/if}
					</dd>
				</dl>
				<h3>Activities <span class="faint">{data?.activity_alphabet?.length ?? ''}</span></h3>
				<div class="chips">
					{#each data?.activity_alphabet ?? [] as a (a)}<span class="chip">{a}</span>{/each}
				</div>
				<h3>Indexed pairs</h3>
				{#if !showPairs}
					<ion-button size="small" fill="outline" onclick={loadPairs}>
						Show the activity pairs
					</ion-button>
				{:else if meta?.loading && !meta.withPairs}
					<p class="faint">Loading…</p>
				{:else if data?.indexed_pairs}
					<DataTable rows={data.indexed_pairs} pageSize={15} />
				{/if}
			</div>

			<div class="card">
				<div class="card-head">
					<h2>Tables</h2>
					<span class="sub">click to query</span>
				</div>
				{#if tablesError}
					<p class="faint">{tablesError}</p>
				{:else}
					<ul class="tables">
						{#each tables as t (t)}
							<li><button type="button" onclick={() => useTable(t)}><code>{t}</code></button></li>
						{/each}
					</ul>
				{/if}
			</div>
		</div>

		<div class="card sql">
			<div class="card-head">
				<h2>SQL console</h2>
				<span class="sub">Read-only: SELECT, WITH, SHOW, DESCRIBE, EXPLAIN</span>
			</div>
			<textarea
				class="editor"
				rows="5"
				spellcheck="false"
				aria-label="SQL"
				bind:value={sql}
				onkeydown={onKey}></textarea>
			<div class="sql-actions">
				<ion-button onclick={() => void runSql()} disabled={query.busy}>
					<ion-icon slot="start" icon={playOutline}></ion-icon>Run
				</ion-button>
				<span class="faint kbd">Ctrl + Enter</span>
				<span class="spacer"></span>
				<ion-input
					class="limit"
					label="Row limit"
					label-placement="start"
					type="number"
					min="1"
					value={rowLimit}
					onionInput={(e: Event) =>
						(rowLimit = toText((e as CustomEvent<{ value: unknown }>).detail.value, ''))}
				></ion-input>
			</div>
			<RunStatus run={query} label="Query" />
			{#if sqlResult}
				<p class="faint count">
					{formatNumber(sqlResult.row_count)}
					{sqlResult.row_count === 1 ? 'row' : 'rows'}
				</p>
				{#if sqlRows.length}
					<DataTable rows={sqlRows} columns={sqlResult.columns} pageSize={25} />
				{/if}
			{/if}
		</div>
	</div>
</div>

<style>
	.back {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 0.85rem;
		text-decoration: none;
		margin-bottom: 12px;
	}
	.head-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.current {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--ion-color-primary);
		font-weight: 600;
		font-size: 0.88rem;
		margin-right: 6px;
	}
	.warn {
		color: var(--ion-color-warning);
	}
	.tiles {
		margin-bottom: 16px;
	}
	.layout {
		display: grid;
		grid-template-columns: 380px minmax(0, 1fr);
		gap: 16px;
		align-items: start;
	}
	@media (max-width: 1100px) {
		.layout {
			grid-template-columns: 1fr;
		}
	}
	.col {
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-width: 0;
	}
	.kv {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 6px 16px;
		margin: 0 0 12px;
		font-size: 0.88rem;
	}
	.kv dt {
		color: var(--s-text-2);
	}
	.kv dd {
		margin: 0;
	}
	h3 {
		font-size: 0.85rem;
		margin: 16px 0 8px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
		max-height: 200px;
		overflow: auto;
	}
	.chip {
		font-size: 0.78rem;
		padding: 2px 9px;
		border-radius: 999px;
		background: var(--s-surface-sunken);
	}
	.tables {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
	}
	.tables button {
		width: 100%;
		text-align: left;
		background: none;
		border: none;
		padding: 6px 8px;
		border-radius: 6px;
		color: var(--s-text);
		cursor: pointer;
	}
	.tables button:hover {
		background: var(--s-surface-2);
		color: var(--ion-color-primary);
	}
	.sql {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.editor {
		font-family: var(--s-font-mono);
		font-size: 0.9rem;
		padding: 12px 14px;
		border-radius: 10px;
		border: 1px solid var(--s-border);
		background: var(--s-surface-sunken);
		color: var(--s-text);
		resize: vertical;
		outline: none;
	}
	.editor:focus {
		border-color: var(--ion-color-primary);
		box-shadow: 0 0 0 3px rgba(var(--ion-color-primary-rgb), 0.15);
	}
	.sql-actions {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.spacer {
		flex: 1;
	}
	.limit {
		max-width: 190px;
		font-size: 0.88rem;
	}
	.kbd {
		font-size: 0.78rem;
	}
	.count {
		margin: 0;
		font-size: 0.85rem;
	}
	ion-spinner {
		width: 16px;
		height: 16px;
	}
</style>
