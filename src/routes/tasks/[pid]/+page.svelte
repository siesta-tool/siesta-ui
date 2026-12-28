<script lang="ts">
	import { onDestroy } from 'svelte';
	import {
		arrowBack,
		copyOutline,
		gitBranchOutline,
		refreshOutline,
		repeatOutline,
		stopCircleOutline
	} from 'ionicons/icons';
	import { pipelineRunHref, rerunHref } from '#lib/features/prefill.js';
	import {
		api,
		isApiError,
		retrieveResult,
		unwrap,
		type ApiError,
		type TaskResult
	} from '#lib/api/index.js';
	import ResultViewer from '#lib/components/ResultViewer.svelte';
	import StateBadge from '#lib/components/StateBadge.svelte';
	import { clock } from '#lib/stores/clock.svelte.js';
	import { notify } from '#lib/stores/notify.js';
	import { isActive, tasks, type TaskRecord } from '#lib/stores/tasks.svelte.js';
	import { formatDateTime, formatDuration, secondsBetween } from '#lib/util/format.js';
	import { endpointLabel, parseEndpoint } from '#lib/util/operations.js';
	import { poll } from '#lib/util/poll.js';
	import { toText } from '#lib/util/text.js';
	import { flatParams, taskLog } from '#lib/util/task-params.js';
	import type { PageProps } from './$types';

	let { params }: PageProps = $props();

	let record = $state<TaskRecord | null>(null);
	let error = $state<ApiError | null>(null);
	let result = $state<TaskResult<unknown> | null>(null);
	let resultError = $state<string | null>(null);
	let loadingResult = $state(false);
	let resultFor = '';

	const pid = $derived(params.pid);

	const poller = poll(
		async () => {
			try {
				record = await unwrap(api.GET('/tasks/inspect', { params: { query: { pid } } }));
				error = null;
				if (record.state === 'completed' && resultFor !== pid) void loadResult();
			} catch (e) {
				error = isApiError(e) ? e : null;
			}
		},
		() => (record && !isActive(record) ? 60_000 : 2_000)
	);
	onDestroy(() => poller.stop());

	// A new pid in the same component (navigating between tasks).
	let lastPid = '';
	$effect(() => {
		if (pid === lastPid) return;
		lastPid = pid;
		record = tasks.get(pid) ?? null;
		result = null;
		resultError = null;
		resultFor = '';
		void poller.now();
	});

	async function loadResult() {
		resultFor = pid;
		loadingResult = true;
		resultError = null;
		try {
			result = await retrieveResult(pid);
		} catch (e) {
			resultError = e instanceof Error ? e.message : String(e);
		} finally {
			loadingResult = false;
		}
	}

	async function cancel() {
		await tasks.cancel(pid);
		void poller.now();
	}

	function copyPid() {
		void navigator.clipboard.writeText(pid).then(() => notify.info('Pid copied'));
	}

	const ep = $derived(record ? parseEndpoint(record.endpoint) : null);
	const rerun = $derived(record && !ep?.cli ? rerunHref(record.endpoint, pid) : null);
	const pipelineRun = $derived(
		record ? pipelineRunHref(record.endpoint, pid, record.params) : null
	);
	const paramEntries = $derived(Object.entries(flatParams(record?.params)));
	const resultName = $derived(
		record
			? `${taskLog(record.params) ?? 'result'}_${ep?.path.split('/').pop() ?? 'task'}`
			: 'result'
	);
</script>

<div class="page">
	<a class="back" href="/tasks"><ion-icon icon={arrowBack}></ion-icon> Tasks</a>

	{#if error?.kind === 'not_found' && !record}
		<div class="card empty">
			<h2>No task {pid}</h2>
			<p>It may have been deleted: Siesta keeps only the latest finished tasks.</p>
		</div>
	{:else if !record}
		<div class="card empty">Loading…</div>
	{:else}
		<div class="page-head">
			<div>
				<h1>{endpointLabel(record.endpoint)}</h1>
				<p class="head-meta">
					<StateBadge state={record.state} cancelRequested={record.cancel_requested} />
					<code>{record.endpoint}</code>
					<button class="pid" onclick={copyPid} title="Copy pid">
						<code>{pid}</code><ion-icon icon={copyOutline}></ion-icon>
					</button>
				</p>
			</div>
			<div class="head-actions">
				{#if isActive(record) && !record.cancel_requested}
					<ion-button color="danger" fill="outline" onclick={cancel}>
						<ion-icon slot="start" icon={stopCircleOutline}></ion-icon>Cancel task
					</ion-button>
				{/if}
				{#if pipelineRun}
					<ion-button fill="outline" href={pipelineRun}>
						<ion-icon slot="start" icon={gitBranchOutline}></ion-icon>Show on the pipeline
					</ion-button>
				{/if}
				{#if rerun}
					<ion-button fill="outline" href={rerun}>
						<ion-icon slot="start" icon={repeatOutline}></ion-icon>Run again
					</ion-button>
				{/if}
			</div>
		</div>

		{#if isActive(record)}<ion-progress-bar type="indeterminate" class="progress"
			></ion-progress-bar>{/if}

		<div class="grid layout">
			<div class="card">
				<div class="card-head"><h2>Timeline</h2></div>
				<dl class="kv">
					<dt>Submitted</dt>
					<dd>{formatDateTime(record.submitted_at)}</dd>
					<dt>Started</dt>
					<dd>
						{record.started_at ? formatDateTime(record.started_at) : 'waiting for a slot'}
						<span class="faint">
							· queued {formatDuration(
								secondsBetween(record.submitted_at, record.started_at, clock.now)
							)}
						</span>
					</dd>
					<dt>Finished</dt>
					<dd>
						{record.finished_at ? formatDateTime(record.finished_at) : '–'}
						{#if record.started_at}<span class="faint">
								· ran {formatDuration(
									secondsBetween(record.started_at, record.finished_at, clock.now)
								)}
							</span>{/if}
					</dd>
					<dt>Result type</dt>
					<dd>{record.media_type ?? '–'}</dd>
				</dl>
			</div>

			<div class="card">
				<div class="card-head"><h2>Parameters</h2></div>
				{#if paramEntries.length}
					<dl class="kv">
						{#each paramEntries as [k, v] (k)}
							<dt>{k}</dt>
							<dd class="mono">{toText(v)}</dd>
						{/each}
					</dl>
				{:else}
					<p class="faint">No parameters.</p>
				{/if}
			</div>
		</div>

		{#if record.state === 'failed'}
			<div class="card error-card">
				<div class="card-head"><h2>Error</h2></div>
				<pre>{record.error ?? 'The task failed without a message.'}</pre>
			</div>
		{:else if record.state === 'cancelled' || record.state === 'interrupted'}
			<div class="banner warning">
				This task was {record.state}{record.state === 'interrupted'
					? ' because Siesta stopped while it ran; send its request again'
					: ''}. It has no result.
			</div>
		{/if}

		{#if record.state === 'completed'}
			<div class="card">
				<div class="card-head">
					<h2>Result</h2>
					<ion-button size="small" fill="clear" onclick={loadResult} aria-label="Reload result">
						<ion-icon slot="icon-only" icon={refreshOutline}></ion-icon>
					</ion-button>
				</div>
				{#if loadingResult}
					<div class="empty"><ion-spinner name="dots"></ion-spinner></div>
				{:else if resultError}
					<div class="banner danger">{resultError}</div>
				{:else if result}
					<ResultViewer {result} name={resultName} />
				{/if}
			</div>
		{/if}
	{/if}
</div>

<style>
	.back {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--s-text-2);
		text-decoration: none;
		font-size: 0.88rem;
		margin-bottom: 12px;
	}
	.head-meta {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}
	.head-meta code {
		color: var(--s-text-2);
	}
	.pid {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		border-radius: 8px;
		padding: 2px 8px;
		cursor: pointer;
		color: var(--s-text-2);
	}
	.progress {
		margin: -8px 0 16px;
		border-radius: 2px;
	}
	.layout {
		grid-template-columns: repeat(auto-fit, minmax(min(380px, 100%), 1fr));
		margin-bottom: 16px;
	}
	.kv {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 8px 18px;
		margin: 0;
		font-size: 0.88rem;
	}
	.kv dt {
		color: var(--s-text-2);
	}
	.kv dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.error-card {
		border-left: 3px solid var(--ion-color-danger);
		margin-bottom: 16px;
	}
	.error-card pre {
		margin: 0;
		white-space: pre-wrap;
		font-family: var(--s-font-mono);
		font-size: 0.82rem;
		color: var(--ion-color-danger);
	}
	.head-actions {
		display: flex;
		gap: 8px;
	}
</style>
