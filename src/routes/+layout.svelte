<script lang="ts">
	import '../app.css';
	import favicon from '#lib/assets/favicon.svg';
	import AppShell from '#lib/components/AppShell.svelte';
	import { setupIonic } from '#lib/ionic.js';
	import { backend } from '#lib/stores/backend.svelte.js';
	import { endpoint } from '#lib/stores/endpoint.svelte.js';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { tasks } from '#lib/stores/tasks.svelte.js';
	import { theme } from '#lib/stores/theme.svelte.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	setupIonic();
	theme.start();
	endpoint.start(); // before any request: it selects the backend requests go to
	backend.start();
	tasks.start();
	void logContext.refresh();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<AppShell>
	{@render children()}
</AppShell>
