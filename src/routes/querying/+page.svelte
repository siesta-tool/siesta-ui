<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { page } from '$app/state';
	import { addOutline, helpCircleOutline, playOutline, refreshOutline } from 'ionicons/icons';
	import DataTable from '#lib/components/DataTable.svelte';
	import LogTarget from '#lib/components/LogTarget.svelte';
	import RequireLog from '#lib/components/RequireLog.svelte';
	import RunStatus from '#lib/components/RunStatus.svelte';
	import { metadata } from '#lib/features/logs/metadata.svelte.js';
	import { loadPrefill } from '#lib/features/prefill.js';
	import { appendActivity, PATTERN_HELP, summarizePair } from '#lib/features/querying/stats.js';
	import { fieldErrorsOf, TaskRun } from '#lib/features/run.svelte.js';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { formatDuration, formatNumber, formatPercent } from '#lib/util/format.js';
	import { toText } from '#lib/util/text.js';

	type Method = 'detection' | 'statistics' | 'exploration';
	const METHODS: { id: Method; label: string; action: string; about: string }[] = [
		{
			id: 'detection',
			label: 'Detection',
			action: 'Detect',
			about: 'The traces that match the pattern, with the positions of the matched events'
		},
		{
			id: 'statistics',
			label: 'Statistics',
			action: 'Get statistics',
			about: 'Counts and durations of each pair of consecutive activities in the pattern'
		},
		{
			id: 'exploration',
			label: 'Exploration',
			action: 'Explore',
			about: 'The activities most likely to follow the pattern'
		}
	];

	const runs = {
		detection: new TaskRun('querying_detection'),
		statistics: new TaskRun('querying_statistics'),
		exploration: new TaskRun('querying_exploration')
	};
	onDestroy(() => Object.values(runs).forEach((r) => r.dispose()));

	let method = $state<Method>('detection');
	let pattern = $state('');
	let support = $state('');
	let exploreMode = $state('accurate');
	let exploreK = $state('10');
	let activityFilter = $state('');
	let localError = $state<string | null>(null);

	const run = $derived(runs[method]);
	const meta = $derived(metadata.get(logContext.namespace, logContext.log));
	const alphabet = $derived(meta?.data?.activity_alphabet ?? []);
	const shownActivities = $derived(
		alphabet.filter((a) => a.toLowerCase().includes(activityFilter.toLowerCase())).slice(0, 80)
	);
	const fieldErrors = $derived(fieldErrorsOf(run.error));

	// The alphabet, once per log.
	$effect(() => {
		const ns = logContext.namespace;
		const log = logContext.log;
		if (log) untrack(() => void metadata.ensure(ns, log));
	});

	// ?from=<pid>: run again with the parameters of an earlier query.
	$effect(() => {
		const from = page.url.searchParams.get('from');
		void loadPrefill(from).then((p) => {
			if (!p) return;
			const m = METHODS.find((x) => p.endpoint.endsWith(`/querying/${x.id}`));
			if (m) method = m.id;
			const q = (p.params.query ?? {}) as Record<string, unknown>;
			pattern = toText(q.pattern, '');
			if (q.explore_mode) exploreMode = toText(q.explore_mode);
			if (q.explore_k !== undefined) exploreK = toText(q.explore_k);
			if (p.params.support_threshold !== undefined) support = toText(p.params.support_threshold);
			if (typeof p.params.log_name === 'string' && p.params.log_name !== logContext.log) {
				logContext.select(
					toText(p.params.storage_namespace, logContext.namespace),
					p.params.log_name
				);
			}
		});
	});

	async function submit() {
		localError = null;
		if (!pattern.trim()) {
			localError = 'Enter a pattern';
			return;
		}
		const s = support.trim() === '' ? undefined : Number(support);
		if (s !== undefined && !(s >= 0 && s <= 1)) {
			localError = 'Support threshold must be between 0 and 1';
			return;
		}
		const query: Record<string, unknown> = { pattern: pattern.trim() };
		if (method === 'exploration') {
			query.explore_mode = exploreMode;
			if (exploreMode === 'hybrid') query.explore_k = Number(exploreK) || 10;
		}
		const body = {
			log_name: logContext.log,
			storage_namespace: logContext.namespace,
			query,
			...(s !== undefined ? { support_threshold: s } : {})
		};
		await runs[method].start({ body });
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
			e.preventDefault();
			void submit();
		}
	}

	function add(activity: string) {
		pattern = appendActivity(pattern, activity);
	}

	const detection = $derived(
		runs.detection.result?.kind === 'json' ? runs.detection.result.data : null
	);
	const statistics = $derived(
		runs.statistics.result?.kind === 'json'
			? runs.statistics.result.data.pairs.map(summarizePair)
			: null
	);
	const exploration = $derived(
		runs.exploration.result?.kind === 'json'
			? [...runs.exploration.result.data.explored].sort((a, b) => b.support - a.support)
			: null
	);
	const maxExplored = $derived(Math.max(1e-9, ...(exploration ?? []).map((e) => e.support)));
</script>

<div class="page">
	<div class="page-head">
		<div>
			<h1>Querying</h1>
			<p>Find traces that follow a pattern, measure its steps, or see what comes next.</p>
		</div>
		<LogTarget />
	</div>

	<RequireLog>
		<div class="layout">
			<div class="card editor">
				<ion-segment
					value={method}
					onionChange={(e: Event) => (method = (e as CustomEvent<{ value: Method }>).detail.value)}
				>
					{#each METHODS as m (m.id)}
						<ion-segment-button value={m.id}><ion-label>{m.label}</ion-label></ion-segment-button>
					{/each}
				</ion-segment>
				<p class="about muted">{METHODS.find((m) => m.id === method)?.about}</p>

				<label class="pattern-label" for="pattern">Pattern</label>
				<textarea
					id="pattern"
					class={['pattern', { invalid: !!localError || !!fieldErrors.query }]}
					rows="3"
					spellcheck="false"
					placeholder="e.g. paid !packed shipped"
					bind:value={pattern}
					onkeydown={onKey}></textarea>

				<div class="activities">
					<div class="act-head">
						<span class="faint">
							{#if meta?.loading && !alphabet.length}
								Loading the activities of {logContext.log}…
							{:else if meta?.error}
								Could not load the activities: {meta.error}
							{:else}
								{alphabet.length} activities · click to add
							{/if}
						</span>
						{#if alphabet.length > 12}
							<input
								class="filter"
								type="search"
								placeholder="Filter"
								aria-label="Filter activities"
								bind:value={activityFilter}
							/>
						{/if}
						<ion-button
							size="small"
							fill="clear"
							title="Reload the activities"
							disabled={meta?.loading}
							onclick={() => void metadata.load(logContext.namespace, logContext.log)}
						>
							<ion-icon slot="icon-only" icon={refreshOutline}></ion-icon>
						</ion-button>
					</div>
					<div class="chips">
						{#each shownActivities as a (a)}
							<button type="button" class="chip" onclick={() => add(a)}>{a}</button>
						{/each}
						{#if alphabet.length > shownActivities.length && !activityFilter}
							<span class="faint">
								+{alphabet.length - shownActivities.length} more; filter to find them
							</span>
						{/if}
					</div>
				</div>

				<div class="options">
					<ion-input
						label="Support threshold"
						label-placement="stacked"
						fill="outline"
						type="number"
						step="0.05"
						min="0"
						max="1"
						placeholder="0 (all)"
						value={support}
						onionInput={(e: Event) =>
							(support = toText((e as CustomEvent<{ value: unknown }>).detail.value, ''))}
					></ion-input>
					{#if method === 'exploration'}
						<ion-select
							label="Mode"
							label-placement="stacked"
							fill="outline"
							interface="popover"
							value={exploreMode}
							onionChange={(e: Event) =>
								(exploreMode = toText((e as CustomEvent<{ value: unknown }>).detail.value))}
						>
							<ion-select-option value="accurate">Accurate</ion-select-option>
							<ion-select-option value="fast">Fast</ion-select-option>
							<ion-select-option value="hybrid">Hybrid</ion-select-option>
						</ion-select>
						{#if exploreMode === 'hybrid'}
							<ion-input
								label="Candidates (k)"
								label-placement="stacked"
								fill="outline"
								type="number"
								min="0"
								value={exploreK}
								onionInput={(e: Event) =>
									(exploreK = toText((e as CustomEvent<{ value: unknown }>).detail.value, ''))}
							></ion-input>
						{/if}
					{/if}
				</div>

				{#if localError}<p class="error">{localError}</p>{/if}

				<div class="actions">
					<ion-button onclick={() => void submit()} disabled={run.busy}>
						<ion-icon slot="start" icon={playOutline}></ion-icon>
						{METHODS.find((m) => m.id === method)?.action}
					</ion-button>
					<span class="faint kbd">Ctrl + Enter</span>
				</div>
				<RunStatus {run} label={METHODS.find((m) => m.id === method)?.label} />
			</div>

			<details class="card help" open>
				<summary>
					<ion-icon icon={helpCircleOutline} aria-hidden="true"></ion-icon> Pattern syntax
				</summary>
				<table class="data">
					<tbody>
						{#each PATTERN_HELP as [p, means] (p)}
							<tr>
								<td>
									<button type="button" class="example" onclick={() => (pattern = p)}>
										<code>{p}</code>
									</button>
								</td>
								<td class="muted">{means}</td>
							</tr>
						{/each}
					</tbody>
				</table>
				<p class="faint">
					Names other than letters, digits, <code>_</code> and <code>:</code> go in quotes:
					<code>"Check ticket"</code>. The full syntax is in the
					<a
						href="https://siesta-tool.github.io/usage/pattern-language/"
						target="_blank"
						rel="noreferrer"
					>
						pattern language reference
					</a>.
				</p>
			</details>
		</div>

		{#if method === 'detection' && detection}
			<div class="card results">
				<div class="card-head">
					<h2>Matching traces</h2>
					<span class="sub">{formatDuration(detection.time)}</span>
				</div>
				<div class="figures">
					<div>
						<span class="big">{formatNumber(detection.total)}</span><span class="faint">
							traces
						</span>
					</div>
					<div>
						<span class="big">{formatPercent(detection.support)}</span><span class="faint">
							of the log
						</span>
					</div>
				</div>
				{#if detection.detected.length}
					<DataTable
						rows={detection.detected.map((d) => ({
							trace_id: d.trace_id,
							positions: d.positions.join(', '),
							support: d.support
						}))}
					/>
				{:else}
					<div class="empty">No trace matches this pattern.</div>
				{/if}
			</div>
		{:else if method === 'statistics' && statistics}
			<div class="card results">
				<div class="card-head">
					<h2>Pair statistics</h2>
					<span class="sub">
						{formatDuration(
							runs.statistics.result?.kind === 'json' ? runs.statistics.result.data.time : null
						)}
					</span>
				</div>
				{#if statistics.length}
					<div class="table-wrap">
						<table class="data">
							<thead>
								<tr>
									<th>Pair</th>
									<th class="num">Completions</th>
									<th class="num">Mean</th>
									<th class="num">Std dev</th>
									<th class="num">Min</th>
									<th class="num">Max</th>
								</tr>
							</thead>
							<tbody>
								{#each statistics as s (`${s.source}\u0000${s.target}`)}
									<tr>
										<td><b>{s.source}</b> <span class="faint">→</span> <b>{s.target}</b></td>
										<td class="num">{formatNumber(s.completions)}</td>
										<td class="num">{formatDuration(s.mean)}</td>
										<td class="num">{formatDuration(s.std)}</td>
										<td class="num">{formatDuration(s.min)}</td>
										<td class="num">{formatDuration(s.max)}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{:else}
					<div class="empty">None of the pattern's pairs occur in the log.</div>
				{/if}
			</div>
		{:else if method === 'exploration' && exploration}
			<div class="card results">
				<div class="card-head">
					<h2>What comes next</h2>
					<span class="sub">
						{formatDuration(
							runs.exploration.result?.kind === 'json' ? runs.exploration.result.data.time : null
						)}
					</span>
				</div>
				{#if exploration.length}
					<ol class="ranked">
						{#each exploration as e (e.next_activity)}
							<li>
								<span class="name">{e.next_activity}</span>
								<span class="bar" aria-hidden="true">
									<span style:width="{(e.support / maxExplored) * 100}%"></span>
								</span>
								<span class="pct">{formatPercent(e.support)}</span>
								<ion-button
									size="small"
									fill="clear"
									title="Add to the pattern"
									onclick={() => add(e.next_activity)}
								>
									<ion-icon slot="icon-only" icon={addOutline}></ion-icon>
								</ion-button>
							</li>
						{/each}
					</ol>
				{:else}
					<div class="empty">Nothing follows this pattern.</div>
				{/if}
			</div>
		{/if}
	</RequireLog>
</div>

<style>
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 380px;
		gap: 16px;
		align-items: start;
		margin-bottom: 16px;
	}
	@media (max-width: 1100px) {
		.layout {
			grid-template-columns: 1fr;
		}
	}
	.editor {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	ion-segment {
		max-width: 480px;
	}
	.about {
		margin: 0;
		font-size: 0.88rem;
	}
	.pattern-label {
		font-size: 0.78rem;
		font-weight: 600;
		color: var(--s-text-2);
		margin-bottom: -6px;
	}
	.pattern {
		font-family: var(--s-font-mono);
		font-size: 1rem;
		padding: 12px 14px;
		border-radius: 10px;
		border: 1px solid var(--s-border);
		background: var(--s-surface-sunken);
		color: var(--s-text);
		resize: vertical;
		outline: none;
	}
	.pattern:focus {
		border-color: var(--ion-color-primary);
		box-shadow: 0 0 0 3px rgba(var(--ion-color-primary-rgb), 0.15);
	}
	.pattern.invalid {
		border-color: var(--ion-color-danger);
	}
	.act-head {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 0.82rem;
	}
	.act-head span {
		flex: 1;
	}
	.filter {
		font: inherit;
		font-size: 0.82rem;
		padding: 4px 10px;
		border-radius: 8px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text);
		width: 160px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 6px;
		max-height: 150px;
		overflow: auto;
		align-items: center;
	}
	.chip {
		font: inherit;
		font-size: 0.8rem;
		padding: 3px 10px;
		border-radius: 999px;
		border: 1px solid var(--s-border);
		background: var(--s-surface-2);
		color: var(--s-text);
		cursor: pointer;
	}
	.chip:hover {
		border-color: var(--ion-color-primary);
		color: var(--ion-color-primary);
	}
	.options {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(180px, 220px));
		gap: 12px;
	}
	.options ion-input,
	.options ion-select {
		--border-radius: 8px;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.kbd {
		font-size: 0.78rem;
	}
	.error {
		color: var(--ion-color-danger);
		margin: 0;
		font-size: 0.85rem;
	}
	.help summary {
		cursor: pointer;
		font-weight: 650;
		font-size: 0.95rem;
		display: flex;
		align-items: center;
		gap: 6px;
		margin-bottom: 8px;
	}
	.help summary ion-icon {
		color: var(--ion-color-primary);
	}
	.help td {
		font-size: 0.8rem;
		vertical-align: top;
	}
	.help p {
		font-size: 0.8rem;
		margin: 10px 0 0;
	}
	.example {
		background: none;
		border: none;
		padding: 0;
		cursor: pointer;
		color: var(--ion-color-primary);
		text-align: left;
	}
	.results {
		margin-bottom: 16px;
	}
	.figures {
		display: flex;
		gap: 32px;
		margin-bottom: 14px;
	}
	.figures div {
		display: flex;
		align-items: baseline;
		gap: 6px;
	}
	.big {
		font-size: 1.6rem;
		font-weight: 700;
	}
	.ranked {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.ranked li {
		display: grid;
		grid-template-columns: minmax(120px, 260px) 1fr 64px 40px;
		align-items: center;
		gap: 12px;
		padding: 4px 6px;
		border-radius: 8px;
	}
	.ranked li:hover {
		background: var(--s-surface-2);
	}
	.name {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.bar {
		height: 10px;
		background: var(--s-surface-sunken);
		border-radius: 4px;
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--viz-series-1);
		border-radius: 0 4px 4px 0;
	}
	.pct {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
</style>
