<script lang="ts">
	import { backend } from '#lib/stores/backend.svelte.js';
	import { endpoint } from '#lib/stores/endpoint.svelte.js';

	const view = $derived.by(() => {
		switch (backend.state) {
			case 'ok':
				return {
					tone: backend.compatibility === 'older-minor' ? 'warning' : 'good',
					text: `API ${backend.apiVersion}`,
					title:
						backend.compatibility === 'older-minor'
							? `The backend's API ${backend.apiVersion} is older than the UI's ${backend.uiApiVersion}: some features may be missing.`
							: `Connected. ${backend.message}`
				};
			case 'unreachable':
				return { tone: 'critical', text: 'Unreachable', title: backend.message };
			case 'incompatible':
				return {
					tone: 'critical',
					text: `API ${backend.apiVersion ?? '?'} unsupported`,
					title: 'Incompatible backend'
				};
			default:
				return { tone: 'neutral', text: 'Connecting…', title: 'Checking the backend' };
		}
	});
</script>

<button
	class="pill tone-{view.tone}"
	title={`${view.title}\n${endpoint.current ?? ''}\nClick to choose the Siesta API.`}
	onclick={() => endpoint.open()}
>
	<span class="dot"></span>
	<span>{view.text}</span>
</button>

<style>
	.pill {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		height: 30px;
		padding: 0 12px;
		border-radius: 999px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text);
		font: inherit;
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}
	.dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--c);
		box-shadow: 0 0 0 3px rgba(var(--c-rgb), 0.18);
	}
	.tone-good {
		--c: var(--ion-color-success);
		--c-rgb: var(--ion-color-success-rgb);
	}
	.tone-warning {
		--c: var(--ion-color-warning);
		--c-rgb: var(--ion-color-warning-rgb);
	}
	.tone-critical {
		--c: var(--ion-color-danger);
		--c-rgb: var(--ion-color-danger-rgb);
	}
	.tone-neutral {
		--c: var(--ion-color-medium);
		--c-rgb: var(--ion-color-medium-rgb);
	}
</style>
