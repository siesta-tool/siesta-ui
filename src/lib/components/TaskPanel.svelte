<script lang="ts">
	import { closeOutline, openOutline, stopCircleOutline } from 'ionicons/icons';
	import { menuController } from '@ionic/core/components';
	import { clock } from '#lib/stores/clock.svelte.js';
	import { isActive, tasks } from '#lib/stores/tasks.svelte.js';
	import { formatDuration, relativeTime, secondsBetween } from '#lib/util/format.js';
	import { endpointLabel } from '#lib/util/operations.js';
	import { taskLog } from '#lib/util/task-params.js';
	import StateBadge from './StateBadge.svelte';

	const recent = $derived(tasks.list.filter((t) => !isActive(t)).slice(0, 8));
	const close = () => menuController.close('tasks');
</script>

<div class="panel">
	<header>
		<div>
			<h2>Tasks</h2>
			<span class="faint">{tasks.active.length} active</span>
		</div>
		<ion-button fill="clear" color="medium" aria-label="Close" onclick={close}>
			<ion-icon slot="icon-only" icon={closeOutline}></ion-icon>
		</ion-button>
	</header>

	<section>
		<h3>Running and queued</h3>
		{#each tasks.active as t (t.pid)}
			<div class="task">
				<div class="row">
					<a href="/tasks/{encodeURIComponent(t.pid)}" onclick={close}>
						{endpointLabel(t.endpoint)}
					</a>
					<StateBadge state={t.state} cancelRequested={t.cancel_requested} />
				</div>
				<div class="row meta">
					<span>
						{taskLog(t.params) ?? ''}
						{#if t.state === 'running'}· {formatDuration(
								secondsBetween(t.started_at, null, clock.now)
							)}{:else}· waiting {formatDuration(
								secondsBetween(t.submitted_at, null, clock.now)
							)}{/if}
					</span>
					{#if !t.cancel_requested}
						<ion-button
							size="small"
							fill="clear"
							color="danger"
							onclick={() => tasks.cancel(t.pid)}
						>
							<ion-icon slot="start" icon={stopCircleOutline}></ion-icon>Cancel
						</ion-button>
					{/if}
				</div>
				{#if t.state === 'running'}<ion-progress-bar type="indeterminate"></ion-progress-bar>{/if}
			</div>
		{:else}
			<p class="empty">Nothing is running.</p>
		{/each}
	</section>

	<section>
		<h3>Recently finished</h3>
		{#each recent as t (t.pid)}
			<a class="task link" href="/tasks/{encodeURIComponent(t.pid)}" onclick={close}>
				<div class="row">
					<span class="name">{endpointLabel(t.endpoint)}</span>
					<StateBadge state={t.state} />
				</div>
				<div class="row meta">
					<span>{taskLog(t.params) ?? ''} · {relativeTime(t.finished_at, clock.now)}</span>
					<span>{formatDuration(secondsBetween(t.started_at, t.finished_at))}</span>
				</div>
			</a>
		{:else}
			<p class="empty">No finished tasks.</p>
		{/each}
	</section>

	<footer>
		<ion-button expand="block" fill="outline" href="/tasks" onclick={close}>
			All tasks <ion-icon slot="end" icon={openOutline}></ion-icon>
		</ion-button>
	</footer>
</div>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--s-surface);
		overflow-y: auto;
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 16px 12px 8px 20px;
	}
	header h2 {
		margin: 0;
		font-size: 1.1rem;
	}
	header .faint {
		font-size: 0.8rem;
	}
	section {
		padding: 4px 12px 12px;
	}
	h3 {
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--s-text-3);
		margin: 12px 8px 8px;
	}
	.task {
		display: block;
		padding: 10px 10px 8px;
		border-radius: 10px;
		border: 1px solid var(--s-border);
		margin-bottom: 8px;
		color: inherit;
		text-decoration: none;
		background: var(--s-surface-2);
	}
	.task.link:hover {
		border-color: rgba(var(--ion-color-primary-rgb), 0.4);
	}
	.row {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
	}
	.row a,
	.name {
		font-weight: 600;
		font-size: 0.9rem;
		color: var(--s-text);
		text-decoration: none;
	}
	.meta {
		font-size: 0.78rem;
		color: var(--s-text-2);
		margin-top: 4px;
		min-height: 22px;
	}
	ion-progress-bar {
		margin-top: 6px;
		border-radius: 2px;
	}
	.empty {
		padding: 12px;
		font-size: 0.85rem;
	}
	footer {
		margin-top: auto;
		padding: 12px 20px 20px;
	}
</style>
