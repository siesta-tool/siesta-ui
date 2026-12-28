<script lang="ts">
	import { onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		addOutline,
		alertCircleOutline,
		checkmarkDoneOutline,
		cloudUploadOutline,
		gitNetworkOutline,
		playOutline,
		refreshOutline,
		trashOutline
	} from 'ionicons/icons';
	import { submitTask } from '#lib/api/index.js';
	import StateBadge from '#lib/components/StateBadge.svelte';
	import {
		missingModule,
		pipelinesApi,
		type Alert,
		type PipelineSummary,
		type RunSummary,
		type WatchdogStatus
	} from '#lib/features/pipelines/api.js';
	import { TRIGGERS } from '#lib/features/pipelines/notation.js';
	import type { TriggerType } from '#lib/features/pipelines/model.js';
	import { IMPORT_KEY, TEMPLATES } from '#lib/features/pipelines/templates.js';
	import { clock } from '#lib/stores/clock.svelte.js';
	import { confirmByName } from '#lib/stores/confirm.js';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { notify } from '#lib/stores/notify.js';
	import { tasks } from '#lib/stores/tasks.svelte.js';
	import {
		formatDateTime,
		formatDuration,
		relativeTime,
		secondsBetween
	} from '#lib/util/format.js';
	import { poll } from '#lib/util/poll.js';

	type Tab = 'pipelines' | 'runs' | 'alerts' | 'watchdog';
	const TABS: { value: Tab; label: string }[] = [
		{ value: 'pipelines', label: 'Pipelines' },
		{ value: 'runs', label: 'Runs' },
		{ value: 'alerts', label: 'Alerts' },
		{ value: 'watchdog', label: 'Watchdog' }
	];
	const initial = page.url.searchParams.get('tab');
	let tab = $state<Tab>(TABS.some((t) => t.value === initial) ? (initial as Tab) : 'pipelines');

	function setTab(e: Event) {
		tab = String((e as CustomEvent<{ value: unknown }>).detail.value) as Tab;
		const url = new URL(page.url.href);
		if (tab === 'pipelines') url.searchParams.delete('tab');
		else url.searchParams.set('tab', tab);
		void goto(url, { replace: true, shallow: true });
		void poller.now();
	}

	let pipelines = $state<PipelineSummary[]>([]);
	let runs = $state<(RunSummary & { pipelineId: string | null })[]>([]);
	let alerts = $state<Alert[]>([]);
	let watchdog = $state<WatchdogStatus | null>(null);
	let loaded = $state(false);
	let unavailable = $state(false);
	let error = $state<string | null>(null);
	let alertFilter = $state<'open' | 'acknowledged' | 'all'>('open');
	let runFilter = $state<string>('');
	let openAlerts = $state(0);

	const nameOf = (id: string | null | undefined) =>
		(id && pipelines.find((p) => p.id === id)?.name) || id || 'Try-out';

	async function refresh() {
		try {
			const list = await pipelinesApi.list();
			pipelines = list.pipelines;
			unavailable = false;
			error = null;
			const open = await pipelinesApi.alerts({ state: 'open' });
			openAlerts = open.total;
			if (tab === 'runs') {
				// Runs carry no pipeline id: ask per pipeline, and the rest are try-outs.
				const per = await Promise.all(
					pipelines.map((p) =>
						pipelinesApi.runs(p.id).then((r) => r.runs.map((x) => ({ ...x, pipelineId: p.id })))
					)
				);
				const all = await pipelinesApi.runs();
				const known = new Set(per.flat().map((r) => r.pid));
				runs = [
					...per.flat(),
					...all.runs.filter((r) => !known.has(r.pid)).map((r) => ({ ...r, pipelineId: null }))
				].sort((a, b) => b.submitted_at.localeCompare(a.submitted_at));
			} else if (tab === 'alerts') {
				alerts =
					alertFilter === 'open'
						? open.alerts
						: (await pipelinesApi.alerts(alertFilter === 'all' ? {} : { state: alertFilter }))
								.alerts;
			} else if (tab === 'watchdog') {
				watchdog = await pipelinesApi.watchdog();
			}
		} catch (e) {
			if (missingModule(e)) unavailable = true;
			else error = e instanceof Error ? e.message : String(e);
		} finally {
			loaded = true;
		}
	}

	const poller = poll(refresh, () => 10_000);
	onDestroy(() => poller.stop());

	// ---- Actions ----

	async function toggle(p: PipelineSummary, enabled: boolean) {
		try {
			await pipelinesApi.setEnabled(p.id, enabled);
			await poller.now();
		} catch (e) {
			notify.error(e);
		}
	}

	async function runNow(p: PipelineSummary) {
		try {
			const task = await submitTask('pipelines_run', { body: { pipeline_id: p.id } });
			tasks.watch(task.pid);
			notify.info(`Running ${p.name}.`, {
				text: 'Watch',
				href: `/pipelines/${encodeURIComponent(p.id)}?run=${encodeURIComponent(task.pid)}`
			});
			setTimeout(() => void poller.now(), 1500);
		} catch (e) {
			notify.error(e, `${p.name} did not start`);
		}
	}

	async function remove(p: PipelineSummary) {
		const ok = await confirmByName({
			header: 'Delete pipeline',
			message: `Delete “${p.name}” and its state? Its runs and alerts stay until they are evicted.`,
			name: p.name,
			action: 'Delete'
		});
		if (!ok) return;
		try {
			await pipelinesApi.remove(p.id);
			notify.success(`Deleted ${p.name}.`);
			await poller.now();
		} catch (e) {
			notify.error(e);
		}
	}

	async function acknowledge(a: Alert) {
		try {
			await pipelinesApi.acknowledge(a.alert_id);
			await poller.now();
		} catch (e) {
			notify.error(e);
		}
	}

	let fileInput = $state<HTMLInputElement>();
	async function importFile(file: File | undefined) {
		if (!file) return;
		try {
			const text = await file.text();
			JSON.parse(text);
			sessionStorage.setItem(IMPORT_KEY, text);
			await goto('/pipelines/new');
		} catch {
			notify.warning(`${file.name} is not a JSON pipeline definition.`);
		}
	}

	const SEVERITY: Record<string, string> = {
		info: 'primary',
		warning: 'warning',
		critical: 'danger'
	};
	const shownRuns = $derived(
		runFilter ? runs.filter((r) => (r.pipelineId ?? '') === runFilter) : runs
	);
	const runHref = (r: (typeof runs)[number]) =>
		r.pipelineId
			? `/pipelines/${encodeURIComponent(r.pipelineId)}?run=${encodeURIComponent(r.pid)}`
			: `/tasks/${encodeURIComponent(r.pid)}`;
</script>

<div class="page">
	<div class="page-head">
		<div>
			<h1>Pipelines</h1>
			<p>
				Chain Siesta's methods into graphs that run on a schedule, on new events, or after each
				other.
			</p>
		</div>
		<div class="head-actions">
			<input
				type="file"
				accept=".json,application/json"
				hidden
				bind:this={fileInput}
				onchange={(e) => void importFile(e.currentTarget.files?.[0])}
			/>
			<ion-button fill="outline" onclick={() => fileInput?.click()}>
				<ion-icon slot="start" icon={cloudUploadOutline}></ion-icon>Import
			</ion-button>
			<ion-button href="/pipelines/new?template=blank">
				<ion-icon slot="start" icon={addOutline}></ion-icon>New pipeline
			</ion-button>
		</div>
	</div>

	{#if unavailable}
		<div class="banner warning">
			<ion-icon icon={alertCircleOutline} aria-hidden="true"></ion-icon>
			<div>
				<b>This Siesta API has no pipelines.</b> Pipelines need API version 1.2 or later; upgrade the
				backend.
			</div>
		</div>
	{:else}
		{#if error}
			<div class="banner danger">
				<ion-icon icon={alertCircleOutline} aria-hidden="true"></ion-icon>
				<div>{error}</div>
			</div>
		{/if}

		<div class="tabs-row">
			<ion-segment value={tab} onionChange={setTab}>
				{#each TABS as t (t.value)}
					<ion-segment-button value={t.value}>
						<ion-label>
							{t.label}{#if t.value === 'pipelines' && pipelines.length}{` (${pipelines.length})`}{/if}{#if t.value === 'alerts' && openAlerts}
								<span class="alert-count">{openAlerts}</span>{/if}
						</ion-label>
					</ion-segment-button>
				{/each}
			</ion-segment>
			<ion-button fill="clear" size="small" onclick={() => void poller.now()} title="Refresh">
				<ion-icon slot="icon-only" icon={refreshOutline}></ion-icon>
			</ion-button>
		</div>

		{#if tab === 'pipelines'}
			{#if loaded && !pipelines.length}
				<div class="start">
					<div class="start-intro">
						<ion-icon icon={gitNetworkOutline} aria-hidden="true"></ion-icon>
						<h2>Start from a template</h2>
						<p class="muted">
							{logContext.log
								? `On ${logContext.log}; change the log in the editor.`
								: 'Choose a log in the header first, or set it in the editor.'}
						</p>
					</div>
					<div class="templates">
						{#each TEMPLATES as t (t.id)}
							<a class="template card" href="/pipelines/new?template={t.id}">
								<b>{t.title}</b>
								<span class="muted">{t.about}</span>
							</a>
						{/each}
					</div>
				</div>
			{:else if pipelines.length}
				<div class="card table-wrap">
					<table class="data">
						<thead>
							<tr>
								<th>Pipeline</th>
								<th>Triggers</th>
								<th>Enabled</th>
								<th>Last run</th>
								<th>Next</th>
								<th class="num">Alerts</th>
								<th>Updated</th>
								<th></th>
							</tr>
						</thead>
						<tbody>
							{#each pipelines as p (p.id)}
								<tr>
									<td>
										<a href="/pipelines/{encodeURIComponent(p.id)}">{p.name}</a>
										{#if p.description}<div class="faint desc">{p.description}</div>{/if}
									</td>
									<td>
										<span class="triggers">
											{#each p.trigger_types as t (t)}
												<span class="trig" title={TRIGGERS[t as TriggerType]?.label ?? t}>
													<ion-icon icon={TRIGGERS[t as TriggerType]?.icon} aria-hidden="true"
													></ion-icon>
												</span>
											{:else}<span class="faint">manual</span>{/each}
										</span>
									</td>
									<td>
										<ion-toggle
											checked={p.enabled}
											aria-label="Enabled"
											onionChange={(e: Event) =>
												void toggle(p, (e as CustomEvent<{ checked: boolean }>).detail.checked)}
										></ion-toggle>
									</td>
									<td>
										{#if p.last_run}
											<a
												class="run-link"
												href="/pipelines/{encodeURIComponent(p.id)}?run={encodeURIComponent(
													p.last_run.pid
												)}"
											>
												<StateBadge state={p.last_run.state} />
												<span class="faint">
													{relativeTime(p.last_run.submitted_at, clock.now)}
												</span>
											</a>
										{:else}<span class="faint">never</span>{/if}
									</td>
									<td>
										{#if p.next_fire_at}<span title={formatDateTime(p.next_fire_at)}>
												{relativeTime(p.next_fire_at, clock.now)}
											</span>{:else}<span class="faint">–</span>{/if}
									</td>
									<td class="num">
										{#if p.open_alerts}<a
												class="alert-count"
												href="/pipelines?tab=alerts"
												onclick={() => (tab = 'alerts')}
											>
												{p.open_alerts}
											</a>{:else}<span class="faint">0</span>{/if}
									</td>
									<td>
										<span class="faint" title={formatDateTime(p.updated_at)}>
											{relativeTime(p.updated_at, clock.now)} · v{p.version}
										</span>
									</td>
									<td class="row-actions">
										<ion-button
											size="small"
											fill="clear"
											title="Run now"
											aria-label="Run now"
											onclick={() => void runNow(p)}
										>
											<ion-icon slot="icon-only" icon={playOutline}></ion-icon>
										</ion-button>
										<ion-button
											size="small"
											fill="clear"
											color="danger"
											title="Delete"
											aria-label="Delete"
											onclick={() => void remove(p)}
										>
											<ion-icon slot="icon-only" icon={trashOutline}></ion-icon>
										</ion-button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<div class="more-templates">
					<span class="faint">New from a template:</span>
					{#each TEMPLATES as t (t.id)}
						<a href="/pipelines/new?template={t.id}" title={t.about}>{t.title}</a>
					{/each}
				</div>
			{:else}
				<div class="empty"><ion-spinner name="crescent"></ion-spinner></div>
			{/if}
		{:else if tab === 'runs'}
			<div class="card">
				<div class="card-head">
					<h2>Runs</h2>
					<select
						class="filter"
						bind:value={runFilter}
						onchange={() => void poller.now()}
						aria-label="Pipeline"
					>
						<option value="">All pipelines</option>
						{#each pipelines as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
					</select>
				</div>
				{#if shownRuns.length}
					<div class="table-wrap">
						<table class="data">
							<thead>
								<tr>
									<th>State</th><th>Pipeline</th><th>Trigger</th><th>Started</th><th class="num">
										Duration
									</th><th>Run</th>
								</tr>
							</thead>
							<tbody>
								{#each shownRuns as r (r.pid)}
									<tr class="clickable" onclick={() => void goto(runHref(r))}>
										<td><StateBadge state={r.state} /></td>
										<td>{nameOf(r.pipelineId)}</td>
										<td>
											{String(
												(r.trigger as { type?: string } | null)?.type ?? 'manual'
											)}{#if (r.trigger as { id?: string } | null)?.id}<span class="faint">
													· {(r.trigger as { id?: string }).id}
												</span>{/if}
										</td>
										<td title={formatDateTime(r.submitted_at)}>
											{relativeTime(r.started_at ?? r.submitted_at, clock.now)}
										</td>
										<td class="num">
											{formatDuration(secondsBetween(r.started_at, r.finished_at, clock.now))}
										</td>
										<td>
											<a href={runHref(r)} onclick={(e) => e.stopPropagation()}>
												<code>{r.pid.slice(0, 8)}</code>
											</a>{#if r.error}<span class="faint err" title={r.error}>
													{r.error}
												</span>{/if}
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{:else}
					<div class="empty">No runs yet.</div>
				{/if}
			</div>
		{:else if tab === 'alerts'}
			<div class="card">
				<div class="card-head">
					<h2>Alerts</h2>
					<ion-segment
						class="small-seg"
						value={alertFilter}
						onionChange={(e: Event) => {
							alertFilter = String(
								(e as CustomEvent<{ value: unknown }>).detail.value
							) as typeof alertFilter;
							void poller.now();
						}}
					>
						<ion-segment-button value="open"><ion-label>Open</ion-label></ion-segment-button>
						<ion-segment-button value="acknowledged">
							<ion-label>Acknowledged</ion-label>
						</ion-segment-button>
						<ion-segment-button value="all"><ion-label>All</ion-label></ion-segment-button>
					</ion-segment>
				</div>
				{#if alerts.length}
					<ul class="alerts">
						{#each alerts as a (a.alert_id)}
							<li
								class={[
									'alert',
									`sev-${SEVERITY[a.severity] ?? 'medium'}`,
									{ acked: a.state === 'acknowledged' }
								]}
							>
								<div class="alert-main">
									<span class="sev">{a.severity}</span>
									<div class="alert-text">
										<b>{a.message}</b>
										<span class="faint">
											{a.pipeline_id ? '' : 'try-out · '}<a
												href={a.pipeline_id
													? `/pipelines/${encodeURIComponent(a.pipeline_id)}${a.pid ? `?run=${encodeURIComponent(a.pid)}` : ''}`
													: '#'}
											>
												{a.pipeline_name || nameOf(a.pipeline_id)}
											</a>
											· node <code>{a.node_id}</code>
											· value {JSON.stringify(
												a.value
											)}{#if a.threshold !== null && a.threshold !== undefined}, threshold {JSON.stringify(
													a.threshold
												)}{/if}
											{#if a.occurrences > 1}· {a.occurrences} runs{/if}
											· {relativeTime(a.last_fired_at, clock.now)}
										</span>
									</div>
									{#if a.state === 'open'}
										<ion-button size="small" fill="outline" onclick={() => void acknowledge(a)}>
											<ion-icon slot="start" icon={checkmarkDoneOutline}></ion-icon>Acknowledge
										</ion-button>
									{:else}
										<span class="faint small">
											acknowledged {relativeTime(a.acknowledged_at, clock.now)}
										</span>
									{/if}
								</div>
								{#if a.details && Object.keys(a.details).length}
									<details>
										<summary>Details</summary>
										<pre>{JSON.stringify(a.details, null, 2)}</pre>
									</details>
								{/if}
							</li>
						{/each}
					</ul>
				{:else}
					<div class="empty">{alertFilter === 'open' ? 'No open alerts.' : 'No alerts.'}</div>
				{/if}
			</div>
		{:else if tab === 'watchdog' && watchdog}
			<div class="grid cols-2">
				<div class="card">
					<div class="card-head"><h2>Watchdog</h2></div>
					<dl class="facts">
						<div>
							<dt>Enabled</dt>
							<dd>{watchdog.enabled ? 'yes' : 'no (pipelines_watchdog_enabled)'}</dd>
						</div>
						<div>
							<dt>Runs in this process</dt>
							<dd>{watchdog.running ? 'yes' : 'no'}</dd>
						</div>
						<div>
							<dt>Starts runs</dt>
							<dd>
								{watchdog.leader
									? 'this process'
									: watchdog.leader_process
										? 'another process'
										: 'no process'}
							</dd>
						</div>
						<div>
							<dt>Checks every</dt>
							<dd>{watchdog.poll_seconds} s</dd>
						</div>
						{#if watchdog.leader_process}<div class="wide">
								<dt>Leader</dt>
								<dd><code>{JSON.stringify(watchdog.leader_process)}</code></dd>
							</div>{/if}
						{#if watchdog.queued.length}<div class="wide">
								<dt>Queued runs</dt>
								<dd>{watchdog.queued.map(nameOf).join(', ')}</dd>
							</div>{/if}
					</dl>
					{#if !watchdog.enabled}
						<p class="faint small">
							Turn it on with the <a href="/system">pipelines_watchdog_enabled</a> setting.
						</p>
					{/if}
				</div>
				<div class="card">
					<div class="card-head">
						<h2>Triggers</h2>
						<span class="sub">{watchdog.triggers.length}</span>
					</div>
					{#if watchdog.triggers.length}
						<table class="data">
							<thead><tr><th>Pipeline</th><th>Trigger</th><th>Next</th></tr></thead>
							<tbody>
								{#each watchdog.triggers as t (`${t.pipeline_id}/${t.trigger_id}`)}
									<tr class={{ off: !t.pipeline_enabled }}>
										<td>
											<a href="/pipelines/{encodeURIComponent(t.pipeline_id)}">
												{nameOf(t.pipeline_id)}
											</a>
										</td>
										<td>
											<ion-icon icon={TRIGGERS[t.type].icon} aria-hidden="true"></ion-icon>
											{t.trigger_id}{#if !t.pipeline_enabled}<span class="faint">
													· paused
												</span>{/if}
										</td>
										<td>
											{#if t.next_fire_at}<span title={formatDateTime(t.next_fire_at)}>
													{relativeTime(t.next_fire_at, clock.now)}
												</span>{:else}<span class="faint">
													{t.type === 'schedule' ? '–' : 'on events'}
												</span>{/if}
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					{:else}
						<div class="empty">No pipeline has triggers.</div>
					{/if}
				</div>
			</div>
		{:else if tab === 'watchdog'}
			<div class="empty"><ion-spinner name="crescent"></ion-spinner></div>
		{/if}
	{/if}
</div>

<style>
	.head-actions {
		display: flex;
		gap: 8px;
	}
	.tabs-row {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 14px;
	}
	.tabs-row ion-segment {
		width: auto;
		max-width: 560px;
	}
	.alert-count {
		display: inline-block;
		min-width: 18px;
		padding: 0 6px;
		border-radius: 999px;
		background: var(--ion-color-danger);
		color: #fff !important;
		font-size: 0.72rem;
		font-weight: 700;
		text-align: center;
		text-decoration: none;
		margin-left: 4px;
	}
	.desc {
		font-size: 0.78rem;
		max-width: 420px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.triggers {
		display: inline-flex;
		gap: 4px;
	}
	.trig {
		width: 24px;
		height: 24px;
		border-radius: 50%;
		border: 1.5px solid var(--ion-color-success);
		color: var(--ion-color-success);
		display: inline-grid;
		place-items: center;
		font-size: 13px;
	}
	.run-link {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-weight: 400 !important;
	}
	.row-actions {
		white-space: nowrap;
		text-align: right;
	}
	.start {
		display: grid;
		gap: 18px;
	}
	.start-intro ion-icon {
		font-size: 30px;
		color: var(--ion-color-primary);
	}
	.start-intro h2 {
		margin: 6px 0 2px;
		font-size: 1.15rem;
	}
	.start-intro p {
		margin: 0;
	}
	.templates {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
		gap: 12px;
	}
	.template {
		display: flex;
		flex-direction: column;
		gap: 4px;
		text-decoration: none;
		color: var(--s-text);
		transition: border-color 0.15s;
	}
	.template:hover {
		border-color: var(--ion-color-primary);
	}
	.template span {
		font-size: 0.85rem;
	}
	.more-templates {
		display: flex;
		gap: 12px;
		align-items: center;
		margin-top: 12px;
		font-size: 0.85rem;
	}
	.filter {
		font: inherit;
		font-size: 0.85rem;
		padding: 5px 10px;
		border-radius: 8px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text);
	}
	.err {
		font-size: 0.78rem;
		max-width: 320px;
		display: inline-block;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		vertical-align: bottom;
	}
	.small-seg {
		width: auto;
	}
	.alerts {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.alert {
		border: 1px solid var(--s-border);
		border-left: 4px solid var(--tone);
		border-radius: 10px;
		padding: 10px 14px;
		--tone: var(--ion-color-medium);
	}
	.alert.sev-warning {
		--tone: var(--ion-color-warning);
	}
	.alert.sev-danger {
		--tone: var(--ion-color-danger);
	}
	.alert.sev-primary {
		--tone: var(--ion-color-primary);
	}
	.alert.acked {
		opacity: 0.7;
	}
	.alert-main {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.sev {
		font-size: 0.66rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--tone);
		width: 60px;
	}
	.alert-text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.alert-text span {
		font-size: 0.8rem;
	}
	.alert details summary {
		cursor: pointer;
		font-size: 0.8rem;
		color: var(--s-text-2);
		margin-top: 6px;
	}
	.alert pre {
		margin: 6px 0 0;
		padding: 10px;
		border-radius: 8px;
		background: var(--s-surface-sunken);
		font-size: 0.75rem;
		max-height: 240px;
		overflow: auto;
	}
	.small {
		font-size: 0.8rem;
	}
	.facts {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px 16px;
		margin: 0;
	}
	.facts .wide {
		grid-column: 1 / -1;
	}
	.facts dt {
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--s-text-3);
	}
	.facts dd {
		margin: 2px 0 0;
		overflow-wrap: anywhere;
	}
	tr.off td {
		opacity: 0.6;
	}
</style>
