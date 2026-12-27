<script lang="ts">
	import { alertCircleOutline, checkmarkCircle, stopCircleOutline } from 'ionicons/icons';
	import type { TaskOperationId } from '#lib/api/index.js';
	import type { TaskRun } from '#lib/features/run.svelte.js';
	import { clock } from '#lib/stores/clock.svelte.js';
	import { formatDuration } from '#lib/util/format.js';

	let {
		run,
		label = 'Task'
	}: {
		run: TaskRun<TaskOperationId>;
		/** What the task does, e.g. "Mining". */
		label?: string;
	} = $props();

	const elapsed = $derived(
		run.startedAt === null ? 0 : ((run.finishedAt ?? clock.now) - run.startedAt) / 1000
	);
	const taskHref = $derived(run.pid ? `/tasks/${encodeURIComponent(run.pid)}` : null);
	const fieldErrors = $derived(run.error?.fieldErrors ?? []);
</script>

{#if run.busy}
	<div class="status running" role="status">
		<ion-spinner name="crescent" aria-hidden="true"></ion-spinner>
		<div class="text">
			<b>{run.phase === 'submitting' ? 'Submitting…' : `${label} running`}</b>
			<span class="faint">
				{formatDuration(elapsed)}
				{#if taskHref}· task <a href={taskHref}><code>{run.pid?.slice(0, 8)}</code></a>{/if}
			</span>
		</div>
		{#if run.phase === 'running'}
			<ion-button size="small" fill="clear" color="danger" onclick={() => void run.cancel()}>
				<ion-icon slot="start" icon={stopCircleOutline}></ion-icon>Cancel
			</ion-button>
		{/if}
		<ion-progress-bar type="indeterminate"></ion-progress-bar>
	</div>
{:else if run.phase === 'failed' && run.error}
	<div class="banner danger" role="alert">
		<ion-icon icon={alertCircleOutline} aria-hidden="true"></ion-icon>
		<div class="text">
			<b>
				{run.error.kind === 'cancelled'
					? `${label} was cancelled`
					: run.error.kind === 'validation'
						? 'The request was rejected'
						: `${label} failed`}
			</b>
			<div>{run.error.message}</div>
			{#if fieldErrors.length}
				<ul>
					{#each fieldErrors as f, i (i)}<li>
							<code>{f.field || '(request)'}</code>: {f.message}
						</li>{/each}
				</ul>
			{/if}
			{#if taskHref}<a href={taskHref}>Open the task</a>{/if}
		</div>
	</div>
{:else if run.phase === 'done'}
	<div class="status done">
		<ion-icon icon={checkmarkCircle} aria-hidden="true"></ion-icon>
		<span>
			{label} finished in {formatDuration(elapsed)}
			{#if taskHref}<span class="faint">
					· task <a href={taskHref}><code>{run.pid?.slice(0, 8)}</code></a>
				</span>{/if}
		</span>
	</div>
{/if}

<style>
	.status {
		position: relative;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px 16px;
		border-radius: var(--s-radius-sm);
		border: 1px solid var(--s-border);
		background: var(--s-surface-2);
		overflow: hidden;
		font-size: 0.9rem;
	}
	.status .text {
		display: flex;
		flex-direction: column;
		flex: 1;
	}
	.status ion-progress-bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 2px;
	}
	.status ion-spinner {
		width: 20px;
		height: 20px;
		color: var(--ion-color-primary);
	}
	.status.done {
		padding: 8px 12px;
		color: var(--s-text-2);
		background: transparent;
		border-color: transparent;
	}
	.status.done ion-icon {
		color: var(--ion-color-success);
		font-size: 18px;
	}
	.banner {
		margin-bottom: 0;
	}
	.banner ul {
		margin: 6px 0;
		padding-left: 18px;
	}
	.banner a {
		font-size: 0.85rem;
	}
	.text b {
		font-weight: 650;
	}
</style>
