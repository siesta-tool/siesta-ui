<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { refreshOutline } from 'ionicons/icons';
	import StateBadge from '#lib/components/StateBadge.svelte';
	import { clock } from '#lib/stores/clock.svelte.js';
	import { isActive, tasks, type TaskRecord } from '#lib/stores/tasks.svelte.js';
	import {
		formatDateTime,
		formatDuration,
		relativeTime,
		secondsBetween
	} from '#lib/util/format.js';
	import { endpointLabel } from '#lib/util/operations.js';
	import { taskLog } from '#lib/util/task-params.js';

	type Filter = 'all' | 'active' | 'completed' | 'failed' | 'stopped';
	const FILTERS: { value: Filter; label: string; test: (t: TaskRecord) => boolean }[] = [
		{ value: 'all', label: 'All', test: () => true },
		{ value: 'active', label: 'Active', test: isActive },
		{ value: 'completed', label: 'Completed', test: (t) => t.state === 'completed' },
		{ value: 'failed', label: 'Failed', test: (t) => t.state === 'failed' },
		{
			value: 'stopped',
			label: 'Cancelled / interrupted',
			test: (t) => t.state === 'cancelled' || t.state === 'interrupted'
		}
	];

	const initial = page.url.searchParams.get('state');
	let filter = $state<Filter>(
		FILTERS.some((f) => f.value === initial) ? (initial as Filter) : 'all'
	);
	let search = $state('');

	const counts = $derived(
		Object.fromEntries(FILTERS.map((f) => [f.value, tasks.list.filter(f.test).length]))
	);
	const shown = $derived.by(() => {
		const test = FILTERS.find((f) => f.value === filter)!.test;
		const q = search.trim().toLowerCase();
		return tasks.list.filter(
			(t) =>
				test(t) &&
				(!q ||
					t.pid.toLowerCase().includes(q) ||
					t.endpoint.toLowerCase().includes(q) ||
					endpointLabel(t.endpoint).toLowerCase().includes(q) ||
					(taskLog(t.params) ?? '').toLowerCase().includes(q))
		);
	});

	function setFilter(e: Event) {
		filter = String((e as CustomEvent<{ value: unknown }>).detail.value) as Filter;
		const url = new URL(page.url.href);
		if (filter === 'all') url.searchParams.delete('state');
		else url.searchParams.set('state', filter);
		void goto(url, { replace: true, shallow: true });
	}

	const open = (t: TaskRecord) => goto(`/tasks/${encodeURIComponent(t.pid)}`);
</script>

<div class="page">
	<div class="page-head">
		<div>
			<h1>Tasks</h1>
			<p>
				Every request Siesta runs as a task, from this UI, other clients and the command line.
				Newest first.
			</p>
		</div>
		<ion-button fill="outline" size="small" onclick={() => tasks.refresh().catch(() => {})}>
			<ion-icon slot="start" icon={refreshOutline}></ion-icon>Refresh
		</ion-button>
	</div>

	<div class="card">
		<div class="filters">
			<ion-segment value={filter} onionChange={setFilter} scrollable>
				{#each FILTERS as f (f.value)}
					<ion-segment-button value={f.value}>
						<ion-label>{f.label} <span class="n">{counts[f.value]}</span></ion-label>
					</ion-segment-button>
				{/each}
			</ion-segment>
			<ion-searchbar
				placeholder="Search operation, log or pid"
				debounce={150}
				value={search}
				onionInput={(e: Event) =>
					(search = String((e as CustomEvent<{ value?: string | null }>).detail.value ?? ''))}
			></ion-searchbar>
		</div>

		{#if tasks.error && !tasks.loaded}
			<div class="banner danger">{tasks.error}</div>
		{/if}

		<div class="table-wrap">
			<table class="data">
				<thead>
					<tr>
						<th>State</th><th>Operation</th><th>Log</th><th>Submitted</th><th class="num">
							Queued
						</th><th class="num">Ran</th><th>Pid</th>
					</tr>
				</thead>
				<tbody>
					{#each shown as t (t.pid)}
						<tr class="clickable" onclick={() => open(t)}>
							<td><StateBadge state={t.state} cancelRequested={t.cancel_requested} /></td>
							<td>
								<a href="/tasks/{encodeURIComponent(t.pid)}" onclick={(e) => e.stopPropagation()}>
									{endpointLabel(t.endpoint)}
								</a>
								{#if t.state === 'failed' && t.error}<div class="err" title={t.error}>
										{t.error}
									</div>{/if}
							</td>
							<td>{taskLog(t.params) ?? '–'}</td>
							<td title={formatDateTime(t.submitted_at)}>
								{relativeTime(t.submitted_at, clock.now)}
							</td>
							<td class="num">
								{formatDuration(secondsBetween(t.submitted_at, t.started_at, clock.now))}
							</td>
							<td class="num">
								{t.started_at
									? formatDuration(secondsBetween(t.started_at, t.finished_at, clock.now))
									: '–'}
							</td>
							<td><code class="pid" title={t.pid}>{t.pid.slice(0, 8)}</code></td>
						</tr>
					{:else}
						<tr>
							<td colspan="7" class="empty">{tasks.loaded ? 'No tasks match.' : 'Loading…'}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</div>
</div>

<style>
	.filters {
		display: flex;
		gap: 12px;
		align-items: center;
		flex-wrap: wrap;
		margin-bottom: 8px;
	}
	ion-segment {
		width: auto;
		flex: 1 1 520px;
	}
	ion-segment-button {
		text-transform: none;
		letter-spacing: 0;
		min-width: auto;
	}
	.n {
		opacity: 0.6;
		margin-left: 4px;
	}
	ion-searchbar {
		flex: 0 1 320px;
		--box-shadow: none;
		--background: var(--s-surface-2);
		padding: 0;
	}
	td a {
		color: var(--s-text);
		font-weight: 600;
		text-decoration: none;
	}
	.err {
		color: var(--ion-color-danger);
		font-size: 0.78rem;
		max-width: 420px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	td {
		white-space: nowrap;
	}
	.pid {
		color: var(--s-text-3);
		font-size: 0.75rem;
	}
</style>
