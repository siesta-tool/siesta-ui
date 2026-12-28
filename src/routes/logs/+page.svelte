<script lang="ts">
	import { runQuiet } from '#lib/features/run.svelte.js';
	import {
		addOutline,
		checkmarkOutline,
		chevronForward,
		folderOpenOutline,
		refreshOutline,
		trashOutline
	} from 'ionicons/icons';

	import { metadata } from '#lib/features/logs/metadata.svelte.js';
	import { confirmByName } from '#lib/stores/confirm.js';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { notify } from '#lib/stores/notify.js';

	let deleting = $state<string | null>(null);
	let filter = $state('');

	async function deleteNamespace(ns: string, count: number) {
		const ok = await confirmByName({
			header: `Delete namespace ${ns}?`,
			message: `This deletes all ${count} ${count === 1 ? 'log' : 'logs'} of the namespace and everything stored for them. It cannot be undone.`,
			name: ns,
			action: 'Delete namespace'
		});
		if (!ok) return;
		deleting = ns;
		try {
			await runQuiet('manager_delete_namespace', { query: { storage_namespace: ns } });
			notify.success(`Deleted namespace ${ns}`);
			metadata.invalidate(ns);
		} catch (e) {
			notify.error(e, `Could not delete ${ns}`);
		} finally {
			deleting = null;
			await logContext.refresh();
		}
	}

	const matches = (log: string) => log.toLowerCase().includes(filter.trim().toLowerCase());
</script>

<div class="page">
	<div class="page-head">
		<div>
			<h1>Logs</h1>
			<p>Indexed logs by storage namespace: their contents, tables and an SQL console.</p>
		</div>
		<div class="head-actions">
			<input
				class="filter"
				type="search"
				placeholder="Filter logs"
				aria-label="Filter logs"
				bind:value={filter}
			/>
			<ion-button fill="outline" onclick={() => void logContext.refresh()}>
				<ion-icon slot="start" icon={refreshOutline}></ion-icon>Refresh
			</ion-button>
			<ion-button href="/indexing">
				<ion-icon slot="start" icon={addOutline}></ion-icon>Index a log
			</ion-button>
		</div>
	</div>

	{#if logContext.error}
		<div class="banner danger">Could not load the logs: {logContext.error}</div>
	{/if}

	{#if logContext.loaded && !logContext.namespaces.length}
		<div class="card empty">
			<ion-icon icon={folderOpenOutline} aria-hidden="true"></ion-icon>
			<p>No logs are indexed yet. <a href="/indexing">Index one</a> to get started.</p>
		</div>
	{/if}

	<div class="namespaces">
		{#each logContext.namespaces as ns (ns.name)}
			<section class="card">
				<div class="card-head">
					<div>
						<h2>{ns.name}</h2>
						<span class="sub">{ns.log_count} {ns.log_count === 1 ? 'log' : 'logs'}</span>
					</div>
					<ion-button
						size="small"
						fill="clear"
						color="danger"
						disabled={deleting !== null}
						onclick={() => void deleteNamespace(ns.name, ns.log_count)}
					>
						{#if deleting === ns.name}<ion-spinner name="crescent"></ion-spinner>{:else}<ion-icon
								slot="start"
								icon={trashOutline}
							></ion-icon>{/if}
						Delete namespace
					</ion-button>
				</div>
				<ul class="logs">
					{#each ns.logs.filter(matches) as log (log)}
						{@render row(ns.name, log)}
					{:else}
						<li class="faint none">{ns.logs.length ? 'No log matches the filter.' : 'No logs.'}</li>
					{/each}
				</ul>
			</section>
		{/each}
	</div>
</div>

{#snippet row(ns: string, log: string)}
	<li>
		<a href="/logs/{encodeURIComponent(ns)}/{encodeURIComponent(log)}">
			<span class="name">{log}</span>
			{#if logContext.namespace === ns && logContext.log === log}
				<span class="current">
					<ion-icon icon={checkmarkOutline} aria-hidden="true"></ion-icon> current
				</span>
			{/if}
			<ion-icon class="go" icon={chevronForward} aria-hidden="true"></ion-icon>
		</a>
	</li>
{/snippet}

<style>
	.head-actions {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.filter {
		font: inherit;
		font-size: 0.88rem;
		padding: 7px 12px;
		border-radius: 8px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text);
		width: 200px;
	}
	.namespaces {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(380px, 100%), 1fr));
		gap: 16px;
		align-items: start;
	}
	.card-head > div {
		display: flex;
		align-items: baseline;
		gap: 10px;
	}
	.logs {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.logs li a {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 9px 8px;
		border-radius: 8px;
		color: var(--s-text);
		text-decoration: none;
	}
	.logs li a:hover {
		background: var(--s-surface-2);
	}
	.name {
		flex: 1;
		font-weight: 550;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.current {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-size: 0.75rem;
		color: var(--ion-color-primary);
	}
	.go {
		color: var(--s-text-3);
	}
	.none {
		padding: 8px;
		font-size: 0.85rem;
	}
	.empty ion-icon {
		font-size: 32px;
	}
	ion-spinner {
		width: 16px;
		height: 16px;
		margin-right: 6px;
	}
</style>
