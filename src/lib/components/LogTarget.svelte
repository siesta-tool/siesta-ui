<script lang="ts">
	import { layersOutline } from 'ionicons/icons';
	import { logContext } from '#lib/stores/logContext.svelte.js';
</script>

{#if logContext.log}
	<a
		class="target"
		href="/logs/{encodeURIComponent(logContext.namespace)}/{encodeURIComponent(logContext.log)}"
		title="The log this page works on; change it in the header"
	>
		<ion-icon icon={layersOutline} aria-hidden="true"></ion-icon>
		<span class="ns">{logContext.namespace} /</span>
		<b>{logContext.log}</b>
	</a>
{/if}

<style>
	.target {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border-radius: 999px;
		background: rgba(var(--ion-color-primary-rgb), 0.08);
		color: var(--s-text);
		text-decoration: none;
		font-size: 0.85rem;
	}
	.target:hover {
		background: rgba(var(--ion-color-primary-rgb), 0.14);
	}
	.target ion-icon {
		color: var(--ion-color-primary);
	}
	.ns {
		color: var(--s-text-2);
	}
</style>
