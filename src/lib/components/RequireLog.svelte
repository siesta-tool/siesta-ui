<script lang="ts">
	import type { Snippet } from 'svelte';
	import { layersOutline } from 'ionicons/icons';
	import { logContext } from '#lib/stores/logContext.svelte.js';

	let { children }: { children: Snippet } = $props();
</script>

{#if logContext.log}
	{@render children()}
{:else}
	<div class="card none">
		<ion-icon icon={layersOutline} aria-hidden="true"></ion-icon>
		<h2>{logContext.loaded ? 'Choose a log' : 'Loading logs…'}</h2>
		{#if logContext.loaded}
			<p class="muted">
				{#if logContext.namespaces.length}
					Pick the log to work on in the header.
				{:else}
					There are no indexed logs yet.
				{/if}
				<a href="/indexing">Index a log</a> to add one.
			</p>
		{/if}
	</div>
{/if}

<style>
	.none {
		max-width: 560px;
		padding: 28px 32px;
	}
	.none ion-icon {
		font-size: 28px;
		color: var(--ion-color-primary);
	}
	.none h2 {
		margin: 8px 0 4px;
		font-size: 1.1rem;
	}
	.none p {
		margin: 0;
	}
</style>
