<script lang="ts">
	import { onDestroy } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import {
		alertCircleOutline,
		archiveOutline,
		flashOutline,
		hardwareChipOutline,
		pauseCircleOutline,
		pulseOutline,
		refreshOutline,
		serverOutline,
		stopCircleOutline,
		timeOutline
	} from 'ionicons/icons';
	import { api, unwrap, type Schema } from '#lib/api/index.js';
	import EChart from '#lib/components/EChart.svelte';
	import type { VizColors } from '#lib/components/viz-colors.js';
	import StateBadge from '#lib/components/StateBadge.svelte';
	import StatTile from '#lib/components/StatTile.svelte';
	import {
		durationsByOperation,
		hourlyOutcomes,
		recentFailures
	} from '#lib/features/dashboard/metrics.js';
	import { backend } from '#lib/stores/backend.svelte.js';
	import { clock } from '#lib/stores/clock.svelte.js';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { tasks, type TaskState } from '#lib/stores/tasks.svelte.js';
	import {
		formatDateTime,
		formatDuration,
		formatNumber,
		formatTime,
		LOCALE,
		relativeTime,
		secondsBetween
	} from '#lib/util/format.js';
	import { endpointLabel } from '#lib/util/operations.js';
	import { poll } from '#lib/util/poll.js';
	import { taskLog } from '#lib/util/task-params.js';

	let status = $state<Schema<'SystemStatusResponse'> | null>(null);
	let statusError = $state<string | null>(null);
	let updated = $state<Date | null>(null);
	let showTables = $state({ activity: false, durations: false });

	const poller = poll(
		async () => {
			// Listing the namespaces reads the storage: it tells whether the storage is reachable.
			const storageCheck = logContext.refresh();
			try {
				status = await unwrap(api.GET('/system/status'));
				statusError = null;
				updated = new Date();
			} catch (e) {
				statusError = e instanceof Error ? e.message : String(e);
			}
			await storageCheck;
		},
		() => (tasks.active.length > 0 ? 5_000 : 15_000)
	);
	onDestroy(() => poller.stop());

	function refresh() {
		void poller.now();
		void tasks.refresh().catch(() => {});
	}

	const tm = $derived(status?.tasks ?? null);
	const spark = $derived(status?.spark ?? null);
	const streams = $derived(spark?.active_streams ?? []);
	const hourly = $derived(hourlyOutcomes(tasks.list, Math.floor(clock.now / 60_000) * 60_000));
	const durations = $derived(durationsByOperation(tasks.list));
	const failures = $derived(recentFailures(tasks.list));
	const finished24h = $derived(hourly.reduce((n, b) => n + b.completed + b.failed + b.stopped, 0));
	const totalLogs = $derived(logContext.namespaces.reduce((n, ns) => n + ns.log_count, 0));

	/** Online once the storage manager exists and the namespaces could be listed from it. */
	const storageState = $derived.by((): 'online' | 'offline' | 'checking' => {
		if (status && !status.storage.manager) return 'offline';
		if (logContext.error) return 'offline';
		return status && logContext.loaded ? 'online' : 'checking';
	});

	/** Free task slots: green while at least half are free, amber while some are, red when none. */
	const freeSlots = $derived(tm ? Math.max(0, tm.max_concurrent - tm.running.length) : null);
	const slotsTone = $derived.by(() => {
		if (!tm || freeSlots === null) return 'neutral' as const;
		if (freeSlots === 0) return 'critical' as const;
		return freeSlots * 2 >= tm.max_concurrent ? ('good' as const) : ('warning' as const);
	});

	const STATE_ORDER: TaskState[] = [
		'running',
		'queued',
		'completed',
		'failed',
		'cancelled',
		'interrupted'
	];

	/** Phone-sized screens: fewer axis labels, room for a wrapped legend. */
	const narrow = new MediaQuery('max-width: 640px');
	const hourOnly = new Intl.DateTimeFormat(LOCALE, { hour: 'numeric' });

	function activityOption(c: VizColors) {
		const series = [
			{ key: 'completed', name: 'Completed', color: c.good },
			{ key: 'stopped', name: 'Cancelled / interrupted', color: c.neutral },
			{ key: 'failed', name: 'Failed', color: c.critical }
		] as const;
		// Round only the end of each bar: the topmost non-empty segment.
		const top = hourly.map((b) => (b.failed ? 2 : b.stopped ? 1 : b.completed ? 0 : -1));
		return {
			grid: { left: 36, right: 12, top: narrow.current ? 60 : 36, bottom: 28 },
			legend: {
				top: 0,
				left: 0,
				icon: 'roundRect',
				itemWidth: 10,
				itemHeight: 10,
				textStyle: { color: c.ink2 }
			},
			tooltip: {
				trigger: 'axis',
				axisPointer: { type: 'shadow', shadowStyle: { color: c.grid, opacity: 0.5 } },
				backgroundColor: c.surface,
				borderColor: c.grid,
				textStyle: { color: c.ink }
			},
			xAxis: {
				type: 'category',
				data: hourly.map((b) => (narrow.current ? hourOnly.format(b.start) : formatTime(b.start))),
				axisLine: { lineStyle: { color: c.axis } },
				axisTick: { show: false },
				axisLabel: { color: c.ink2, interval: narrow.current ? 5 : 3, hideOverlap: true }
			},
			yAxis: {
				type: 'value',
				minInterval: 1,
				splitLine: { lineStyle: { color: c.grid } },
				axisLabel: { color: c.ink2 }
			},
			series: series.map((s, i) => ({
				name: s.name,
				type: 'bar',
				stack: 'outcome',
				barMaxWidth: 14,
				color: s.color,
				itemStyle: { borderColor: c.surface, borderWidth: 1 },
				emphasis: { focus: 'series' },
				data: hourly.map((b, j) => ({
					value: b[s.key],
					itemStyle: { borderRadius: top[j] === i ? [4, 4, 0, 0] : 0 }
				}))
			}))
		};
	}

	function durationOption(c: VizColors) {
		const rows = [...durations].reverse();
		return {
			grid: { left: 8, right: 24, top: 8, bottom: 24, containLabel: true },
			tooltip: {
				trigger: 'item',
				backgroundColor: c.surface,
				borderColor: c.grid,
				textStyle: { color: c.ink },
				formatter: (p: { dataIndex: number }) => {
					const r = rows[p.dataIndex];
					return `<b>${r.label}</b><br/>mean ${formatDuration(r.mean)} · ${r.count} run${r.count === 1 ? '' : 's'}`;
				}
			},
			xAxis: {
				type: 'value',
				splitNumber: narrow.current ? 3 : 5,
				splitLine: { lineStyle: { color: c.grid } },
				axisLabel: { color: c.ink2, hideOverlap: true, formatter: (v: number) => formatDuration(v) }
			},
			yAxis: {
				type: 'category',
				data: rows.map((r) => r.label),
				axisLine: { lineStyle: { color: c.axis } },
				axisTick: { show: false },
				axisLabel: { color: c.ink }
			},
			series: [
				{
					type: 'bar',
					barMaxWidth: 14,
					color: c.series1,
					itemStyle: { borderRadius: [0, 4, 4, 0] },
					data: rows.map((r) => r.mean)
				}
			]
		};
	}
</script>

<div class="page">
	<div class="page-head">
		<div>
			<h1>Dashboard</h1>
			<p>
				{#if updated}Updated {relativeTime(updated.toISOString(), clock.now)}{:else}Loading…{/if}
			</p>
		</div>
		<ion-button fill="outline" size="small" onclick={refresh}>
			<ion-icon slot="start" icon={refreshOutline}></ion-icon>Refresh
		</ion-button>
	</div>

	{#if statusError && backend.state === 'ok'}
		<div class="banner danger">
			<ion-icon icon={alertCircleOutline}></ion-icon>
			<span>The system status could not be read: {statusError}</span>
		</div>
	{/if}
	{#if tm?.paused}
		<div class="banner warning">
			<ion-icon icon={pauseCircleOutline}></ion-icon>
			<span>
				<b>Task execution is paused</b>, e.g. while Spark or the storage manager is being recreated.
				New tasks wait.
			</span>
		</div>
	{/if}
	{#if status?.pending_restart?.length}
		<div class="banner warning">
			<ion-icon icon={timeOutline}></ion-icon>
			<span>
				<b>Restart pending.</b> These settings take effect when Siesta is restarted:
				{#each status.pending_restart as key, i (key)}{i ? ', ' : ''}<code>{key}</code>{/each}.
				<a href="/system">System settings</a>
			</span>
		</div>
	{/if}

	<div class="grid tiles">
		<StatTile
			label="Backend"
			icon={serverOutline}
			tone={backend.state === 'ok' ? 'good' : backend.state === 'checking' ? 'neutral' : 'critical'}
			value={backend.state === 'ok'
				? 'Online'
				: backend.state === 'checking'
					? '…'
					: backend.state === 'incompatible'
						? 'Incompatible'
						: 'Offline'}
		>
			<span>
				API {backend.apiVersion ?? '–'}{backend.compatibility === 'older-minor'
					? ' (older than the UI)'
					: ''}
			</span>
			<span>Up since {formatDateTime(status?.started_at)}</span>
		</StatTile>
		<StatTile
			label="Spark"
			icon={flashOutline}
			tone={spark ? (spark.running ? 'good' : 'critical') : 'neutral'}
			value={spark ? (spark.running ? 'Running' : 'Stopped') : '–'}
		>
			<span class="ellipsis" title={spark?.master ?? ''}>{spark?.master ?? '–'}</span>
			<span>
				{spark?.version ? `Spark ${spark.version}` : ''}{streams.length
					? ` · ${streams.length} stream${streams.length > 1 ? 's' : ''}`
					: ''}
			</span>
		</StatTile>
		<StatTile
			label="Storage"
			icon={archiveOutline}
			tone={storageState === 'online'
				? 'good'
				: storageState === 'offline'
					? 'critical'
					: 'neutral'}
			value={storageState === 'online' ? 'Online' : storageState === 'offline' ? 'Offline' : '…'}
		>
			<span class="ellipsis" title={logContext.error ?? ''}>
				{status ? status.storage.type.toUpperCase() : '–'}{status?.storage.manager
					? ` · ${status.storage.manager}`
					: ''}{logContext.error ? ` · ${logContext.error}` : ''}
			</span>
			<span>
				{formatNumber(totalLogs)} log{totalLogs === 1 ? '' : 's'} in {logContext.namespaces.length} namespace{logContext
					.namespaces.length === 1
					? ''
					: 's'}
			</span>
		</StatTile>
		<StatTile
			label="Task slots"
			icon={hardwareChipOutline}
			tone={slotsTone}
			value={tm ? `${tm.running.length} / ${tm.max_concurrent}` : '–'}
		>
			<span>
				{freeSlots ?? '–'} free · {tm?.counts.queued ?? 0} queued · {finished24h} finished in 24 h
			</span>
			<span>Keeps the last {tm?.history ?? '–'} finished tasks</span>
		</StatTile>
	</div>

	<div class="card live section">
		<div class="card-head">
			<h2>Live tasks</h2>
			<a class="sub" href="/tasks">All tasks</a>
		</div>
		{#if tasks.active.length}
			<div class="table-wrap">
				<table class="data">
					<thead>
						<tr>
							<th>Operation</th><th>Log</th><th>State</th><th class="num">Elapsed</th><th></th>
						</tr>
					</thead>
					<tbody>
						{#each tasks.active as t (t.pid)}
							<tr>
								<td>
									<a href="/tasks/{encodeURIComponent(t.pid)}">{endpointLabel(t.endpoint)}</a>
								</td>
								<td>{taskLog(t.params) ?? '–'}</td>
								<td><StateBadge state={t.state} cancelRequested={t.cancel_requested} /></td>
								<td class="num">
									{formatDuration(secondsBetween(t.started_at ?? t.submitted_at, null, clock.now))}
								</td>
								<td class="num">
									{#if !t.cancel_requested}
										<ion-button
											size="small"
											fill="clear"
											color="danger"
											aria-label="Cancel"
											onclick={() => tasks.cancel(t.pid)}
										>
											<ion-icon slot="icon-only" icon={stopCircleOutline}></ion-icon>
										</ion-button>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<div class="empty">
				<ion-icon icon={pulseOutline} class="empty-icon"></ion-icon>
				<div>Nothing is running.</div>
			</div>
		{/if}
	</div>

	<div class="grid cols-2 section">
		<div class="card fill">
			<div class="card-head">
				<h2>Task activity <span class="sub">· finished per hour, last 24 h</span></h2>
				<button class="link-btn" onclick={() => (showTables.activity = !showTables.activity)}>
					{showTables.activity ? 'Chart' : 'Table'}
				</button>
			</div>
			{#if showTables.activity}
				<div class="table-wrap scroll">
					<table class="data compact">
						<thead>
							<tr>
								<th>Hour</th><th class="num">Completed</th><th
									class="num"
									title="Cancelled or interrupted"
								>
									Cancelled
								</th><th class="num">Failed</th>
							</tr>
						</thead>
						<tbody>
							{#each hourly
								.filter((b) => b.completed + b.stopped + b.failed > 0)
								.reverse() as b (b.start.getTime())}
								<tr>
									<td>{narrow.current ? hourOnly.format(b.start) : formatTime(b.start)}</td><td
										class="num"
									>
										{b.completed}
									</td><td class="num">
										{b.stopped}
									</td><td class="num">{b.failed}</td>
								</tr>
							{:else}
								<tr><td colspan="4" class="faint">No task finished in the last 24 hours.</td></tr>
							{/each}
						</tbody>
					</table>
				</div>
			{:else}
				<EChart
					option={activityOption}
					height={240}
					label="Tasks finished per hour over the last 24 hours, by outcome"
				/>
			{/if}
		</div>

		<div class="card">
			<div class="card-head">
				<h2>Recent failures</h2>
				<a class="sub" href="/tasks?state=failed">All failures</a>
			</div>
			{#each failures as t (t.pid)}
				<a class="failure" href="/tasks/{encodeURIComponent(t.pid)}">
					<div class="row">
						<b>{endpointLabel(t.endpoint)}</b>
						<span class="faint">{relativeTime(t.finished_at, clock.now)}</span>
					</div>
					<div class="err">{t.error ?? 'No error message'}</div>
					{#if taskLog(t.params)}<div class="faint small">log {taskLog(t.params)}</div>{/if}
				</a>
			{:else}
				<div class="empty">No failed tasks in the history.</div>
			{/each}
		</div>

		<div class="card">
			<div class="card-head">
				<h2>Mean run time <span class="sub">· completed tasks, by operation</span></h2>
				<button class="link-btn" onclick={() => (showTables.durations = !showTables.durations)}>
					{showTables.durations ? 'Chart' : 'Table'}
				</button>
			</div>
			{#if durations.length === 0}
				<div class="empty">No completed tasks yet.</div>
			{:else if showTables.durations}
				<table class="data">
					<thead>
						<tr><th>Operation</th><th class="num">Mean</th><th class="num">Runs</th></tr>
					</thead>
					<tbody>
						{#each durations as d (d.label)}
							<tr>
								<td>{d.label}</td><td class="num">{formatDuration(d.mean)}</td><td class="num">
									{d.count}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{:else}
				<EChart
					option={durationOption}
					height={Math.max(160, durations.length * 34 + 40)}
					label="Mean run time of completed tasks by operation"
				/>
			{/if}
		</div>
	</div>

	<div class="grid cols-3 section">
		<div class="card">
			<div class="card-head">
				<h2>Logs</h2>
				<a class="sub" href="/logs">Manage</a>
			</div>
			{#each logContext.namespaces as ns (ns.name)}
				<div class="ns">
					<div class="row">
						<b>{ns.name}</b><span class="faint">
							{ns.log_count} log{ns.log_count === 1 ? '' : 's'}
						</span>
					</div>
					<div class="chips">
						{#each ns.logs as log (log)}
							<a class="chip" href="/logs/{encodeURIComponent(ns.name)}/{encodeURIComponent(log)}">
								{log}
							</a>
						{/each}
					</div>
				</div>
			{:else}
				<div class="empty">
					{#if logContext.loaded}No logs yet. <a href="/indexing">Index one</a>.{:else}Loading…{/if}
				</div>
			{/each}
		</div>

		<div class="card">
			<div class="card-head">
				<h2>Task records</h2>
				<span class="sub">by state, whole history</span>
			</div>
			{#if tm}
				<ul class="states">
					{#each STATE_ORDER as s (s)}
						<li>
							<StateBadge state={s} />
							<span class="count">{formatNumber(tm.counts[s] ?? 0)}</span>
						</li>
					{/each}
				</ul>
			{:else}
				<div class="empty">–</div>
			{/if}
		</div>

		<div class="card">
			<div class="card-head">
				<h2>Spark</h2>
				<span class="sub">
					{spark?.application_id ?? ''}
					<a class="configure" href="/system?settings=spark">Configure</a>
				</span>
			</div>
			<dl class="kv">
				<dt>Master</dt>
				<dd class="mono">{spark?.master ?? '–'}</dd>
				<dt>Driver memory</dt>
				<dd>
					{spark?.driver_memory ?? '–'}{spark?.driver_max_heap_mb
						? ` (heap ${formatNumber(spark.driver_max_heap_mb)} MB)`
						: ''}
				</dd>
				<dt>Executor memory</dt>
				<dd>{spark?.executor_memory ?? '–'}</dd>
				<dt>Streams</dt>
				<dd>
					{#if streams.length}{#each streams as s, i (s)}{i ? ', ' : ''}<code>
								{s}
							</code>{/each}{:else}none{/if}
				</dd>
				{#if spark?.ui_url}
					<dt>Spark UI</dt>
					<dd>
						<a href={spark.ui_url} target="_blank" rel="noreferrer" class="mono">{spark.ui_url}</a>
					</dd>
				{/if}
				<dt>Config version</dt>
				<dd>{status?.config_version ?? '–'}</dd>
			</dl>
		</div>
	</div>
</div>

<style>
	.section {
		margin-top: 16px;
	}
	/* The four status tiles: one row on wide screens, two by two, then one column. */
	.grid.tiles {
		grid-template-columns: repeat(4, minmax(0, 1fr));
	}
	@media (max-width: 1199px) {
		.grid.tiles {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	@media (max-width: 599px) {
		.grid.tiles {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	.grid.cols-3 {
		grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr));
	}
	.ellipsis {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.link-btn {
		border: none;
		background: none;
		color: var(--ion-color-primary);
		font: inherit;
		font-size: 0.8rem;
		font-weight: 600;
		cursor: pointer;
	}
	.card-head a.sub {
		color: var(--ion-color-primary);
		text-decoration: none;
		font-weight: 600;
	}
	.card-head h2 .sub {
		font-weight: 500;
	}
	/* A whole row: when nothing runs, one compact line rather than a tall box. */
	.live .empty {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10px;
		padding: 10px 12px 4px;
	}
	.live .empty .empty-icon {
		margin-bottom: 0;
		font-size: 22px;
	}
	.empty-icon {
		font-size: 28px;
		color: var(--s-text-3);
		margin-bottom: 6px;
	}
	/* A card whose table fills the height its grid row gives it (at least the chart's 240 px),
	   scrolling inside rather than leaving a gap below or growing the row. */
	.card.fill {
		display: flex;
		flex-direction: column;
	}
	.card.fill > .scroll {
		flex: 1 1 auto;
		height: 0;
		min-height: 240px;
		max-height: none;
	}
	.scroll {
		max-height: 240px;
		overflow-y: auto;
	}
	.data.compact th,
	.data.compact td {
		white-space: nowrap;
	}
	@media (max-width: 640px) {
		.data.compact th,
		.data.compact td {
			padding-left: 6px;
			padding-right: 6px;
		}
		.data.compact th {
			letter-spacing: 0;
		}
	}
	.data.compact thead th {
		position: sticky;
		top: 0;
		background: var(--s-surface);
	}
	.failure {
		display: block;
		padding: 10px 12px;
		margin: 0 -4px 8px;
		border-radius: 10px;
		border: 1px solid var(--s-border);
		border-left: 3px solid var(--ion-color-danger);
		color: inherit;
		text-decoration: none;
	}
	.failure:hover {
		background: var(--s-surface-2);
	}
	.row {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		font-size: 0.88rem;
	}
	.err {
		font-family: var(--s-font-mono);
		font-size: 0.78rem;
		color: var(--ion-color-danger);
		margin-top: 4px;
		overflow: hidden;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
	}
	.small {
		font-size: 0.75rem;
		margin-top: 2px;
	}
	.ns + .ns {
		margin-top: 14px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 8px;
	}
	.chip {
		padding: 3px 10px;
		border-radius: 999px;
		background: rgba(var(--ion-color-primary-rgb), 0.09);
		color: var(--ion-color-primary);
		font-size: 0.8rem;
		font-weight: 600;
		text-decoration: none;
	}
	.chip:hover {
		background: rgba(var(--ion-color-primary-rgb), 0.18);
	}
	.states {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.states li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 7px 0;
		border-bottom: 1px solid var(--s-border);
	}
	.states li:last-child {
		border-bottom: none;
	}
	.states .count {
		font-weight: 650;
		font-variant-numeric: tabular-nums;
	}
	.kv {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 8px 16px;
		margin: 0;
		font-size: 0.86rem;
	}
	.kv dt {
		color: var(--s-text-2);
	}
	.kv dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
	.configure {
		margin-left: 8px;
		font-weight: 600;
		text-decoration: none;
	}
</style>
