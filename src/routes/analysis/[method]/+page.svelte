<script lang="ts">
	import { arrowBack } from 'ionicons/icons';
	import LogTarget from '#lib/components/LogTarget.svelte';
	import RequireLog from '#lib/components/RequireLog.svelte';
	import AnalysisRunner from '#lib/features/analysis/AnalysisRunner.svelte';
	import { methodById } from '#lib/features/analysis/methods.js';
	import type { PageProps } from './$types';

	let { params }: PageProps = $props();
	const method = $derived(methodById(params.method));
</script>

<div class="page">
	<a class="back" href="/analysis"><ion-icon icon={arrowBack}></ion-icon> Analysis</a>
	{#if method}
		<div class="page-head">
			<div class="title">
				<span class="icon"><ion-icon icon={method.icon} aria-hidden="true"></ion-icon></span>
				<div>
					<h1>{method.title}</h1>
					<p>{method.summary}</p>
				</div>
			</div>
			<LogTarget />
		</div>
		<RequireLog>
			{#key method.id}<AnalysisRunner {method} />{/key}
		</RequireLog>
	{:else}
		<div class="card empty">
			<h2>No analysis called “{params.method}”</h2>
			<p><a href="/analysis">See all analyses</a></p>
		</div>
	{/if}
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
	.title {
		display: flex;
		gap: 14px;
		align-items: center;
	}
	.icon {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border-radius: 12px;
		background: rgba(var(--ion-color-primary-rgb), 0.1);
		color: var(--ion-color-primary);
		font-size: 22px;
	}
</style>
