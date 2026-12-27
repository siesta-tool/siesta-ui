<script lang="ts">
	import { layersOutline } from 'ionicons/icons';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { toText } from '#lib/util/text.js';

	const value = (e: Event) => toText((e as CustomEvent<{ value: unknown }>).detail.value);

	function onNamespace(e: Event) {
		const ns = value(e);
		if (ns === logContext.namespace) return;
		const logs = logContext.namespaces.find((n) => n.name === ns)?.logs ?? [];
		logContext.select(ns, logs[0] ?? '');
	}
</script>

<div class="picker" title="The log that operation forms use by default">
	<ion-icon icon={layersOutline} aria-hidden="true"></ion-icon>
	{#if logContext.namespaces.length === 0}
		<span class="none">{logContext.loaded ? 'No logs yet' : 'Loading logs…'}</span>
	{:else}
		<ion-select
			aria-label="Storage namespace"
			interface="popover"
			value={logContext.namespace}
			onionChange={onNamespace}
		>
			{#each logContext.namespaces as ns (ns.name)}
				<ion-select-option value={ns.name}>{ns.name}</ion-select-option>
			{/each}
		</ion-select>
		<span class="sep">/</span>
		<ion-select
			aria-label="Log"
			interface="popover"
			placeholder="Choose a log"
			value={logContext.log}
			onionChange={(e: Event) => logContext.select(logContext.namespace, value(e))}
		>
			{#each logContext.logs as log (log)}
				<ion-select-option value={log}>{log}</ion-select-option>
			{/each}
		</ion-select>
	{/if}
</div>

<style>
	.picker {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 34px;
		padding: 0 6px 0 12px;
		border: 1px solid var(--s-border);
		border-radius: 10px;
		background: var(--s-surface-2);
		font-size: 0.85rem;
	}
	.picker > ion-icon {
		color: var(--ion-color-primary);
		font-size: 17px;
		width: 17px;
		height: 17px;
		flex: none;
		margin-right: 2px;
	}
	ion-select {
		--padding-start: 4px;
		--padding-end: 4px;
		min-height: 32px;
		font-weight: 600;
		max-width: 170px;
	}
	.sep {
		color: var(--s-text-3);
	}
	.none {
		color: var(--s-text-3);
		padding-right: 8px;
	}
</style>
