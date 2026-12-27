<script lang="ts">
	import { invalidWhen } from '#lib/util/invalid.js';
	import { onDestroy } from 'svelte';
	import { page } from '$app/state';
	import {
		alertCircleOutline,
		arrowUndoOutline,
		keyOutline,
		lockClosedOutline,
		optionsOutline,
		refreshOutline,
		reloadCircleOutline,
		saveOutline,
		warningOutline
	} from 'ionicons/icons';
	import { api, isApiError, unwrap, type Schema } from '#lib/api/index.js';
	import { fieldErrorsOf } from '#lib/features/run.svelte.js';
	import { adminChange, tokenHeader } from '#lib/features/system/admin.js';
	import {
		APPLY_GROUPS,
		controlFor,
		fromDraft,
		toDraft,
		type Control,
		type Draft
	} from '#lib/features/system/settings.js';
	import { adminToken } from '#lib/stores/adminToken.svelte.js';
	import { endpoint } from '#lib/stores/endpoint.svelte.js';
	import { confirmAction, promptValue } from '#lib/stores/confirm.js';
	import { notify } from '#lib/stores/notify.js';
	import { tasks } from '#lib/stores/tasks.svelte.js';
	import { formatDateTime, formatNumber, relativeTime } from '#lib/util/format.js';
	import { poll } from '#lib/util/poll.js';
	import { toText } from '#lib/util/text.js';

	type Setting = Schema<'SettingDescription'>;
	interface ChangeResult {
		restarted: string[];
		cancelled: string[];
		changed?: string[];
		pending_restart?: string[];
	}

	let status = $state<Schema<'SystemStatusResponse'> | null>(null);
	let settings = $state<Setting[]>([]);
	let config = $state<Record<string, unknown> | null>(null);
	let loadError = $state<string | null>(null);
	let busy = $state<string | null>(null);

	let drafts = $state<Record<string, Draft>>({});
	let initial: Record<string, Draft> = {};
	const controls = $derived(
		Object.fromEntries(settings.map((s) => [s.key, controlFor(s.schema)])) as Record<
			string,
			Control
		>
	);

	async function loadStatus() {
		status = await unwrap(api.GET('/system/status'));
	}

	async function loadAll() {
		try {
			const [st, sc, cf] = await Promise.all([
				unwrap(api.GET('/system/status')),
				unwrap(api.GET('/system/schema')),
				unwrap(api.GET('/system/config'))
			]);
			status = st;
			settings = sc.settings;
			config = cf.config;
			initial = Object.fromEntries(
				sc.settings.map((s) => [s.key, s.secret ? '' : toDraft(s.value, controlFor(s.schema))])
			);
			drafts = { ...initial };
			loadError = null;
		} catch (e) {
			loadError = e instanceof Error ? e.message : String(e);
		}
	}

	void loadAll();
	const poller = poll(loadStatus, () => 15_000);
	onDestroy(() => poller.stop());

	// ---- Editing ----
	let group = $state<string>(page.url.searchParams.get('settings') ?? 'live');
	let settingsCard: HTMLDivElement;

	/** Show one group of settings, e.g. Spark's, and scroll to it. */
	function showSettings(g: string) {
		group = g;
		search = '';
		settingsCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
	}
	let search = $state('');

	const parsed = $derived(
		Object.fromEntries(
			settings.map((s) => [
				s.key,
				fromDraft(drafts[s.key] ?? '', controls[s.key] ?? { kind: 'json', nullable: true })
			])
		)
	);
	const changed = $derived(
		settings.filter((s) => {
			const d = drafts[s.key];
			if (s.secret) return typeof d === 'string' && d !== '';
			return JSON.stringify(d) !== JSON.stringify(initial[s.key]);
		})
	);
	const invalid = $derived(changed.filter((s) => !parsed[s.key]?.ok));

	/** What the backend said about values it refused, for as long as they stay as sent. */
	let rejected = $state<Record<string, { draft: string; message: string }>>({});

	/** Why a setting's value cannot be saved: it does not parse, or the backend refused it. */
	function rowError(s: Setting): string | undefined {
		const p = parsed[s.key];
		if (changed.includes(s) && p && !p.ok) return p.error;
		const r = rejected[s.key];
		return r && r.draft === JSON.stringify(drafts[s.key]) ? r.message : undefined;
	}
	const shown = $derived(
		settings.filter((s) =>
			search.trim()
				? `${s.key} ${s.description ?? ''}`.toLowerCase().includes(search.trim().toLowerCase())
				: s.apply === group
		)
	);
	const countIn = (apply: string) => settings.filter((s) => s.apply === apply).length;
	const changedIn = (apply: string) => changed.filter((s) => s.apply === apply).length;

	function summarize(r: ChangeResult, what: string) {
		const parts: string[] = [];
		if (r.changed?.length) parts.push(`changed ${r.changed.join(', ')}`);
		if (r.restarted.length) parts.push(`recreated ${r.restarted.join(' and ')}`);
		if (r.cancelled.length) parts.push(`cancelled ${r.cancelled.length} task(s)`);
		if (r.pending_restart?.length) parts.push(`${r.pending_restart.join(', ')} after a restart`);
		notify.success(parts.length ? `${what}: ${parts.join('; ')}` : `${what}: nothing changed`);
	}

	async function save() {
		if (invalid.length || !changed.length) return;
		const changes = Object.fromEntries(
			changed.map((s) => [s.key, (parsed[s.key] as { ok: true; value: unknown }).value])
		);
		const needsDrain = changed.some((s) => s.apply === 'storage' || s.apply === 'spark');
		if (
			needsDrain &&
			!(await confirmAction({
				header: 'Apply the changes?',
				message:
					'Some changes recreate the Spark session or the storage manager. New tasks wait, and running tasks are awaited first.',
				action: 'Apply'
			}))
		)
			return;
		busy = 'save';
		try {
			const r = await adminChange(({ token, force }) =>
				unwrap(
					api.PUT('/system/update', {
						params: { query: { force }, header: tokenHeader(token) },
						body: changes
					})
				)
			);
			if (r) {
				rejected = {};
				summarize(r, 'Saved');
				await loadAll();
			}
		} catch (e) {
			const fields = isApiError(e) ? fieldErrorsOf(e) : {};
			rejected = Object.fromEntries(
				Object.entries(fields)
					.filter(([key]) => key in drafts)
					.map(([key, message]) => [key, { draft: JSON.stringify(drafts[key]), message }])
			);
			const first = settings.find((s) => s.key in rejected);
			if (first && !shown.includes(first)) showSettings(first.apply);
			notify.error(e, 'Could not save');
		} finally {
			busy = null;
			void tasks.refresh().catch(() => {});
		}
	}

	async function reset(keys: string[] | null) {
		const ok = await confirmAction({
			header: keys ? `Reset ${keys.join(', ')}?` : 'Reset every setting?',
			message: keys
				? 'The override is removed and the value of the base configuration applies again.'
				: 'Every override made here is removed, restoring the base configuration.',
			action: 'Reset',
			danger: !keys
		});
		if (!ok) return;
		busy = keys ? `reset:${keys.join(',')}` : 'reset';
		try {
			const r = await adminChange(({ token, force }) =>
				unwrap(
					api.DELETE('/system/reset', {
						params: { query: { force, ...(keys ? { keys } : {}) }, header: tokenHeader(token) }
					})
				)
			);
			if (r) {
				summarize(r, 'Reset');
				await loadAll();
			}
		} catch (e) {
			notify.error(e, 'Could not reset');
		} finally {
			busy = null;
		}
	}

	async function restart(component: 'spark' | 'storage') {
		const ok = await confirmAction({
			header: component === 'spark' ? 'Restart Spark?' : 'Restart the storage manager?',
			message:
				component === 'spark'
					? 'Recreates the Spark session and the storage manager. New tasks wait while running ones finish.'
					: 'Recreates the storage manager. New tasks wait while running ones finish.',
			action: 'Restart'
		});
		if (!ok) return;
		busy = `restart:${component}`;
		try {
			const r = await adminChange(({ token, force }) =>
				unwrap(
					api.POST('/system/restart', {
						params: { query: { component, force }, header: tokenHeader(token) }
					})
				)
			);
			if (r) {
				summarize(r, component === 'spark' ? 'Spark restarted' : 'Storage restarted');
				await loadStatus();
			}
		} catch (e) {
			notify.error(e, 'Could not restart');
		} finally {
			busy = null;
		}
	}

	async function setToken() {
		const v = await promptValue({
			header: 'Admin token',
			message:
				'Sent with configuration changes when the backend sets SIESTA_ADMIN_TOKEN. Kept for this tab only.',
			type: 'password',
			placeholder: 'Admin token',
			action: 'Save'
		});
		if (v !== null) adminToken.set(v.trim());
	}

	const value = (e: Event) => toText((e as CustomEvent<{ value: unknown }>).detail.value, '');
	const spark = $derived(status?.spark);
	const tm = $derived(status?.tasks);
	const SOURCE: Record<string, string> = {
		default: 'Default',
		env: 'Environment',
		base: 'Config file',
		override: 'Changed here'
	};
	const short = (v: unknown) => {
		const s =
			v === null || v === undefined
				? 'none'
				: typeof v === 'object'
					? JSON.stringify(v)
					: toText(v);
		return s.length > 40 ? `${s.slice(0, 40)}…` : s;
	};
</script>

<div class="page">
	<div class="page-head">
		<div>
			<h1>System</h1>
			<p>Status of the backend, and its configuration.</p>
		</div>
		<div class="head-actions">
			<ion-button fill="outline" onclick={setToken}>
				<ion-icon slot="start" icon={keyOutline}></ion-icon>{adminToken.value
					? 'Admin token set'
					: 'Admin token'}
			</ion-button>
			<ion-button fill="outline" onclick={() => void loadAll()}>
				<ion-icon slot="start" icon={refreshOutline}></ion-icon>Refresh
			</ion-button>
		</div>
	</div>

	{#if loadError}
		<div class="banner danger">
			<ion-icon icon={alertCircleOutline}></ion-icon>Could not load the system state: {loadError}
		</div>
	{/if}
	{#if status?.pending_restart.length}
		<div class="banner warning">
			<ion-icon icon={warningOutline}></ion-icon>
			<div>Restart Siesta to apply: <code>{status.pending_restart.join(', ')}</code></div>
		</div>
	{/if}
	{#if tm?.paused}
		<div class="banner warning">
			<ion-icon icon={warningOutline}></ion-icon>
			<div>Task execution is paused while Siesta reconfigures; new tasks wait in the queue.</div>
		</div>
	{/if}

	<div class="grid cols-4 status">
		<div class="card">
			<div class="card-head"><h2>Siesta</h2></div>
			<dl class="kv">
				<dt>API</dt>
				<dd>
					<code>{endpoint.current ?? '–'}</code>
					<button type="button" class="link" onclick={() => endpoint.open()}>Change</button>
				</dd>
				<dt>Started</dt>
				<dd title={formatDateTime(status?.started_at)}>
					{status?.started_at ? relativeTime(status.started_at) : '–'}
				</dd>
				<dt>Config version</dt>
				<dd>{status?.config_version ?? '–'}</dd>
				<dt>Overrides</dt>
				<dd><code>{status?.overrides_file ?? '–'}</code></dd>
				<dt>Results</dt>
				<dd><code>{status?.files.output_dir ?? '–'}</code></dd>
			</dl>
		</div>
		<div class="card">
			<div class="card-head">
				<h2>Spark</h2>
				<span
					class={['dot', spark?.running ? 'ok' : 'down']}
					title={spark?.running ? 'Running' : 'Stopped'}
				></span>
			</div>
			<dl class="kv">
				<dt>Master</dt>
				<dd><code>{spark?.master ?? '–'}</code></dd>
				<dt>Version</dt>
				<dd>{spark?.version ?? '–'}</dd>
				<dt>Memory</dt>
				<dd>driver {spark?.driver_memory ?? '–'} · executor {spark?.executor_memory ?? '–'}</dd>
				<dt>Streams</dt>
				<dd>{spark?.active_streams?.length ? spark.active_streams.join(', ') : 'none'}</dd>
			</dl>
			<div class="card-actions">
				{#if spark?.ui_url}<a href={spark.ui_url} target="_blank" rel="noreferrer">Spark UI</a>{/if}
				<ion-button size="small" fill="outline" onclick={() => showSettings('spark')}>
					<ion-icon slot="start" icon={optionsOutline}></ion-icon>Configure
				</ion-button>
				<ion-button
					size="small"
					fill="outline"
					disabled={busy !== null}
					onclick={() => void restart('spark')}
				>
					<ion-icon slot="start" icon={reloadCircleOutline}></ion-icon>Restart
				</ion-button>
			</div>
		</div>
		<div class="card">
			<div class="card-head"><h2>Storage</h2></div>
			<dl class="kv">
				<dt>Type</dt>
				<dd>{status?.storage.type ?? '–'}</dd>
				<dt>Manager</dt>
				<dd><code>{status?.storage.manager ?? '–'}</code></dd>
			</dl>
			<div class="card-actions">
				<ion-button
					size="small"
					fill="outline"
					disabled={busy !== null}
					onclick={() => void restart('storage')}
				>
					<ion-icon slot="start" icon={reloadCircleOutline}></ion-icon>Restart
				</ion-button>
			</div>
		</div>
		<div class="card">
			<div class="card-head"><h2>Task manager</h2></div>
			<dl class="kv">
				<dt>Running</dt>
				<dd>{tm ? `${tm.running.length} of ${tm.max_concurrent}` : '–'}</dd>
				<dt>Kept</dt>
				<dd>{tm ? `last ${formatNumber(tm.history)} finished` : '–'}</dd>
				<dt>Records</dt>
				<dd>
					{#if tm}{Object.entries(tm.counts)
							.filter(([, n]) => n)
							.map(([s, n]) => `${n} ${s}`)
							.join(' · ') || 'none'}{:else}–{/if}
				</dd>
			</dl>
			<div class="card-actions"><a href="/tasks">All tasks</a></div>
		</div>
	</div>

	<div class="card settings" bind:this={settingsCard}>
		<div class="card-head">
			<h2>Settings</h2>
			<input
				class="search"
				type="search"
				placeholder="Search settings"
				aria-label="Search settings"
				bind:value={search}
			/>
		</div>
		{#if !search.trim()}
			<ion-segment value={group} onionChange={(e: Event) => (group = value(e))}>
				{#each APPLY_GROUPS as g (g.apply)}
					<ion-segment-button value={g.apply}>
						<ion-label>
							{g.label} <span class="faint">{countIn(g.apply)}</span>{#if changedIn(g.apply)}<span
									class="changed-dot"
									title="Changed"
								></span>{/if}
						</ion-label>
					</ion-segment-button>
				{/each}
			</ion-segment>
			<p class="faint about">{APPLY_GROUPS.find((g) => g.apply === group)?.about}</p>
		{/if}

		<div class="rows">
			{#each shown as s (s.key)}
				{@render settingRow(s)}
			{:else}
				<div class="empty">No setting matches.</div>
			{/each}
		</div>

		<div class="footer">
			<ion-button
				fill="clear"
				color="medium"
				disabled={busy !== null}
				onclick={() => void reset(null)}
			>
				<ion-icon slot="start" icon={arrowUndoOutline}></ion-icon>Reset all overrides
			</ion-button>
			<span class="spacer"></span>
			{#if changed.length}
				<span class="muted">
					{changed.length}
					{changed.length === 1 ? 'change' : 'changes'}{invalid.length
						? ` · ${invalid.length} invalid`
						: ''}
				</span>
				<ion-button fill="outline" color="medium" onclick={() => (drafts = { ...initial })}>
					Discard
				</ion-button>
			{/if}
			<ion-button
				disabled={!changed.length || invalid.length > 0 || busy !== null}
				onclick={() => void save()}
			>
				{#if busy === 'save'}<ion-spinner name="crescent" slot="start"
					></ion-spinner>{:else}<ion-icon slot="start" icon={saveOutline}></ion-icon>{/if}
				Save
			</ion-button>
		</div>
	</div>

	<details class="card raw">
		<summary>Effective configuration (JSON)</summary>
		<pre>{JSON.stringify(config, null, 2)}</pre>
	</details>
</div>

{#snippet settingRow(s: Setting)}
	<div class={['row', { changed: changed.includes(s), locked: s.locked }]}>
		<div class="what">
			<div class="key">
				<code>{s.key}</code>
				<span class={['badge', `src-${s.source}`]}>{SOURCE[s.source] ?? s.source}</span>
				{#if s.env}<span class="badge env" title="Environment variable">${s.env}</span>{/if}
				{#if s.locked}<span class="badge lock">
						<ion-icon icon={lockClosedOutline}></ion-icon>Locked
					</span>{/if}
				{#if s.pending_restart}<span class="badge pending">Restart pending</span>{/if}
				{#if search.trim()}<span class="badge">{s.apply}</span>{/if}
			</div>
			{#if s.description}<p>{s.description}</p>{/if}
			<p class="faint default">Default: <code>{short(s.default)}</code></p>
		</div>
		<div class="control">
			{#if controls[s.key]?.kind === 'boolean'}
				<ion-toggle
					aria-label={s.key}
					checked={drafts[s.key] === true}
					disabled={s.locked}
					onionChange={(e: Event) =>
						(drafts[s.key] = (e as CustomEvent<{ checked: boolean }>).detail.checked)}
				></ion-toggle>
			{:else if controls[s.key]?.kind === 'enum'}
				<ion-select
					aria-label={s.key}
					fill="outline"
					interface="popover"
					disabled={s.locked}
					value={drafts[s.key]}
					onionChange={(e: Event) => (drafts[s.key] = value(e))}
				>
					{#each controls[s.key]?.options ?? [] as o (o)}<ion-select-option value={o}>
							{o}
						</ion-select-option>{/each}
				</ion-select>
			{:else if controls[s.key]?.kind === 'json'}
				<textarea
					class={['json', { invalid: rowError(s) !== undefined }]}
					aria-label={s.key}
					rows="4"
					spellcheck="false"
					disabled={s.locked}
					value={toText(drafts[s.key], '')}
					oninput={(e) => (drafts[s.key] = e.currentTarget.value)}></textarea>
			{:else}
				<ion-input
					aria-label={s.key}
					fill="outline"
					type={s.secret
						? 'password'
						: controls[s.key]?.kind === 'integer' || controls[s.key]?.kind === 'number'
							? 'number'
							: 'text'}
					placeholder={s.secret ? 'Unchanged (hidden)' : controls[s.key]?.nullable ? 'not set' : ''}
					disabled={s.locked}
					value={toText(drafts[s.key], '')}
					{@attach invalidWhen(rowError(s) !== undefined)}
					error-text={rowError(s)}
					onionInput={(e: Event) => (drafts[s.key] = value(e))}
				></ion-input>
			{/if}
			{#if s.source === 'override' && !s.locked}
				<ion-button
					size="small"
					fill="clear"
					color="medium"
					title="Reset to the base configuration"
					disabled={busy !== null}
					onclick={() => void reset([s.key])}
				>
					<ion-icon slot="icon-only" icon={arrowUndoOutline}></ion-icon>
				</ion-button>
			{/if}
		</div>
	</div>
{/snippet}

<style>
	.head-actions {
		display: flex;
		gap: 8px;
	}
	.status {
		margin-bottom: 16px;
	}
	.status .card {
		display: flex;
		flex-direction: column;
	}
	.kv {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 6px 14px;
		margin: 0;
		font-size: 0.86rem;
		flex: 1;
	}
	.kv dt {
		color: var(--s-text-2);
	}
	.kv dd {
		margin: 0;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.card-actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 8px 12px;
		margin-top: 12px;
		font-size: 0.85rem;
	}
	.card-actions a {
		white-space: nowrap;
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
	}
	.dot.ok {
		background: var(--ion-color-success);
	}
	.dot.down {
		background: var(--ion-color-danger);
	}
	.search {
		font: inherit;
		font-size: 0.86rem;
		padding: 6px 12px;
		border-radius: 8px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text);
		width: 240px;
	}
	ion-segment {
		max-width: 560px;
	}
	.about {
		font-size: 0.84rem;
		margin: 8px 0 4px;
	}
	.changed-dot {
		display: inline-block;
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--ion-color-warning);
		margin-left: 6px;
		vertical-align: middle;
	}
	.rows {
		display: flex;
		flex-direction: column;
	}
	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(240px, 380px);
		gap: 20px;
		padding: 14px 8px;
		border-bottom: 1px solid var(--s-border);
		align-items: start;
	}
	.row.changed {
		background: rgba(var(--ion-color-warning-rgb), 0.06);
		box-shadow: inset 3px 0 0 var(--ion-color-warning);
	}
	.key {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
	}
	.key code {
		font-weight: 600;
		font-size: 0.88rem;
	}
	.what p {
		margin: 4px 0 0;
		font-size: 0.84rem;
		color: var(--s-text-2);
	}
	.what .default {
		font-size: 0.76rem;
		color: var(--s-text-3);
	}
	.badge {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-size: 0.7rem;
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--s-surface-sunken);
		color: var(--s-text-2);
	}
	.badge.src-override {
		background: rgba(var(--ion-color-primary-rgb), 0.12);
		color: var(--ion-color-primary);
	}
	.badge.env {
		font-family: var(--s-font-mono);
	}
	.badge.lock {
		background: rgba(var(--ion-color-medium-rgb), 0.18);
	}
	.badge.pending {
		background: rgba(var(--ion-color-warning-rgb), 0.15);
		color: var(--ion-color-warning);
	}
	.control {
		display: flex;
		align-items: flex-start;
		gap: 4px;
	}
	.control > :first-child {
		flex: 1;
	}
	.control ion-toggle {
		flex: none;
		margin-top: 6px;
	}
	.control ion-input,
	.control ion-select {
		--border-radius: 8px;
		min-height: 42px;
	}
	.json {
		font-family: var(--s-font-mono);
		font-size: 0.8rem;
		padding: 8px 10px;
		border-radius: 8px;
		border: 1px solid var(--s-border);
		background: var(--s-surface-sunken);
		color: var(--s-text);
		resize: vertical;
		width: 100%;
	}
	.json.invalid {
		border-color: var(--ion-color-danger);
	}
	.footer {
		position: sticky;
		bottom: 0;
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 12px 0 0;
		background: var(--s-surface);
	}
	.spacer {
		flex: 1;
	}
	.footer ion-spinner {
		width: 16px;
		height: 16px;
		margin-right: 6px;
	}
	.raw {
		margin-top: 16px;
	}
	.raw summary {
		cursor: pointer;
		font-weight: 600;
		font-size: 0.9rem;
	}
	.raw pre {
		margin: 12px 0 0;
		padding: 14px;
		border-radius: 10px;
		background: var(--s-surface-sunken);
		font-family: var(--s-font-mono);
		font-size: 0.8rem;
		max-height: 480px;
		overflow: auto;
	}
	@media (max-width: 800px) {
		.row {
			grid-template-columns: 1fr;
		}
	}
	.link {
		background: none;
		border: none;
		padding: 0;
		margin-left: 6px;
		color: var(--ion-color-primary);
		font: inherit;
		font-size: 0.82rem;
		cursor: pointer;
	}
</style>
