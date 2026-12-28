<script lang="ts">
	import { toText } from '#lib/util/text.js';
	import { onDestroy, tick, untrack } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		alertCircle,
		arrowBack,
		arrowRedoOutline,
		arrowUndoOutline,
		checkmarkCircle,
		chevronDown,
		chevronUp,
		closeOutline,
		codeSlashOutline,
		copyOutline,
		downloadOutline,
		flaskOutline,
		gridOutline,
		playOutline,
		saveOutline,
		stopCircleOutline,
		warning
	} from 'ionicons/icons';
	import { ApiError, downloadBlob, isApiError } from '#lib/api/index.js';
	import StateBadge from '#lib/components/StateBadge.svelte';
	import { loadCatalog, missingModule, pipelinesApi } from '#lib/features/pipelines/api.js';
	import { PipelineEditor } from '#lib/features/pipelines/editor.svelte.js';
	import { autoLayout, hasLayout, layoutTriggers } from '#lib/features/pipelines/geometry.js';
	import Inspector from '#lib/features/pipelines/Inspector.svelte';
	import { specOf, type PipelineSpec, type TriggerType } from '#lib/features/pipelines/model.js';
	import OutputView from '#lib/features/pipelines/OutputView.svelte';
	import Palette from '#lib/features/pipelines/Palette.svelte';
	import PipelineCanvas from '#lib/features/pipelines/PipelineCanvas.svelte';
	import { PipelineRunView } from '#lib/features/pipelines/run.svelte.js';
	import { IMPORT_KEY, TEMPLATES } from '#lib/features/pipelines/templates.js';
	import { confirmAction } from '#lib/stores/confirm.js';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { notify } from '#lib/stores/notify.js';
	import { formatDuration, relativeTime } from '#lib/util/format.js';

	let editor = $state<PipelineEditor | null>(null);
	let loadError = $state<string | null>(null);
	let notAvailable = $state(false);
	/** The canvas's exports (typed here: lint does not see through .svelte imports). */
	let canvas = $state<{ fit(): void; centre(): { x: number; y: number } }>();
	let saving = $state(false);
	let pipelines = $state<{ id: string; name: string }[]>([]);

	const runView = new PipelineRunView();
	onDestroy(() => runView.dispose());

	type Tab = 'problems' | 'run' | 'output' | 'json';
	let tab = $state<Tab>('problems');
	let drawerOpen = $state(false);
	let viewing = $state<{ node: string; port: string } | null>(null);

	// ---- Loading ----

	async function load(id: string) {
		if (editor && editor.id === id) return; // just saved as this id
		loadError = null;
		notAvailable = false;
		editor = null;
		runView.close();
		try {
			const catalog = await loadCatalog();
			let spec: PipelineSpec;
			let stored: { id: string; version: number } | undefined;
			if (id === 'new') {
				const imported = sessionStorage.getItem(IMPORT_KEY);
				sessionStorage.removeItem(IMPORT_KEY);
				const template =
					TEMPLATES.find((t) => t.id === page.url.searchParams.get('template')) ?? TEMPLATES[0];
				spec = imported
					? specOf(JSON.parse(imported) as Record<string, unknown>)
					: template.build({
							namespace: logContext.namespace || 'siesta',
							log: logContext.log || ''
						});
			} else {
				const res = await pipelinesApi.inspect(id);
				spec = specOf(res.pipeline);
				stored = { id: res.pipeline.id, version: res.pipeline.version };
			}
			if (!hasLayout(spec)) autoLayout(catalog, spec);
			else layoutTriggers(spec);
			editor = new PipelineEditor(catalog, spec, stored);
			await tick();
			canvas?.fit();
			const runPid = page.url.searchParams.get('run');
			if (runPid) {
				void runView.open(runPid);
				tab = 'run';
				drawerOpen = true;
			}
		} catch (e) {
			if (
				missingModule(e) &&
				id !== 'new' &&
				!(e instanceof ApiError && /pipeline/i.test(e.message))
			)
				notAvailable = true;
			loadError = e instanceof Error ? e.message : String(e);
		}
	}

	$effect(() => {
		const id = page.params.id ?? 'new';
		untrack(() => void load(id));
	});

	$effect(() => {
		void pipelinesApi
			.list()
			.then((r) => (pipelines = r.pipelines.map((p) => ({ id: p.id, name: p.name }))))
			.catch(() => {});
	});

	// Validate a moment after each change.
	$effect(() => {
		const ed = editor;
		if (!ed) return;
		void ed.json;
		const abort = new AbortController();
		const timer = setTimeout(() => void ed.validate(abort.signal), 450);
		return () => {
			clearTimeout(timer);
			abort.abort();
		};
	});

	// ---- Leaving with unsaved changes ----

	beforeNavigate((nav) => {
		if (!editor?.dirty || saving) return;
		if (nav.type === 'leave') {
			nav.cancel();
			return;
		}
		if (!confirm('Leave the editor? Your unsaved changes will be lost.')) nav.cancel();
	});

	function beforeUnload(e: BeforeUnloadEvent) {
		if (editor?.dirty) e.preventDefault();
	}

	// ---- Adding ----

	function addOperator(operator: string, at?: { x: number; y: number }): string {
		const ed = editor!;
		const params =
			operator === 'source.log' && logContext.log
				? {
						log_name: logContext.log,
						...(logContext.namespace && logContext.namespace !== 'siesta'
							? { storage_namespace: logContext.namespace }
							: {})
					}
				: {};
		return ed.addNode(operator, at ?? canvas?.centre() ?? { x: 200, y: 200 }, params);
	}

	function addTrigger(type: TriggerType) {
		editor?.addTrigger(type, undefined, { namespace: logContext.namespace, log: logContext.log });
	}

	// ---- Saving and running ----

	async function save(): Promise<boolean> {
		const ed = editor;
		if (!ed || saving) return false;
		saving = true;
		try {
			const spec = JSON.parse(ed.json) as PipelineSpec;
			if (!ed.id) {
				const res = await pipelinesApi.create(spec);
				ed.markSaved(res);
				await goto(`/pipelines/${encodeURIComponent(res.pipeline.id)}`, {
					replace: true,
					shallow: true
				});
				notify.success(`Saved ${res.pipeline.name}.`);
			} else {
				try {
					ed.markSaved(await pipelinesApi.update(ed.id, ed.version ?? 0, spec));
				} catch (e) {
					if (!(isApiError(e) && e.kind === 'conflict')) throw e;
					const overwrite = await confirmAction({
						header: 'Changed elsewhere',
						message:
							'This pipeline was changed since you opened it. Replace that version with yours?',
						action: 'Overwrite',
						danger: true
					});
					if (!overwrite) return false;
					const latest = await pipelinesApi.inspect(ed.id);
					ed.markSaved(await pipelinesApi.update(ed.id, latest.pipeline.version, spec));
				}
				notify.success('Saved.');
			}
			return true;
		} catch (e) {
			notify.error(e, 'Not saved');
			if (isApiError(e) && e.kind === 'siesta') {
				tab = 'problems';
				drawerOpen = true;
			}
			return false;
		} finally {
			saving = false;
		}
	}

	async function runStored() {
		const ed = editor;
		if (!ed) return;
		if (ed.dirty || !ed.id) {
			if (!(await save())) return;
		}
		tab = 'run';
		drawerOpen = true;
		viewing = null;
		await runView.start({ pipelineId: ed.id! });
	}

	async function tryRun() {
		const ed = editor;
		if (!ed) return;
		tab = 'run';
		drawerOpen = true;
		viewing = null;
		await runView.start({ spec: JSON.parse(ed.json) as PipelineSpec });
	}

	async function setEnabled(enabled: boolean) {
		const ed = editor;
		if (!ed?.id) {
			ed?.update({ enabled });
			return;
		}
		try {
			const res = await pipelinesApi.setEnabled(ed.id, enabled);
			// Only the flag changed on the server: keep the other unsaved edits.
			const dirty = ed.dirty;
			ed.spec.enabled = res.pipeline.enabled;
			ed.version = res.pipeline.version;
			if (!dirty) ed.markSaved(res);
			notify.info(
				enabled ? 'The watchdog starts this pipeline on its triggers.' : 'Triggers paused.'
			);
		} catch (e) {
			notify.error(e);
		}
	}

	function view(node: string, port: string) {
		viewing = { node, port };
		tab = 'output';
		drawerOpen = true;
	}

	// ---- JSON ----

	let jsonText = $state('');
	let jsonError = $state<string | null>(null);
	$effect(() => {
		if (tab === 'json' && drawerOpen && editor) {
			const json = editor.json;
			untrack(() => {
				jsonText = JSON.stringify(JSON.parse(json), null, 2);
				jsonError = null;
			});
		}
	});
	function applyJson() {
		if (!editor) return;
		try {
			const spec = specOf(JSON.parse(jsonText) as Record<string, unknown>);
			if (!hasLayout(spec)) autoLayout(editor.catalog, spec);
			else layoutTriggers(spec);
			editor.replace(spec);
			jsonError = null;
			void tick().then(() => canvas?.fit());
		} catch (e) {
			jsonError = e instanceof Error ? e.message : String(e);
		}
	}

	// ---- Keyboard ----

	function keydown(e: KeyboardEvent) {
		const ed = editor;
		if (!ed) return;
		const t = e.target as HTMLElement;
		const typing = t.closest(
			'input, textarea, select, [contenteditable="true"], ion-input, ion-textarea'
		);
		const mod = e.ctrlKey || e.metaKey;
		if (mod && e.key.toLowerCase() === 's') {
			e.preventDefault();
			void save();
			return;
		}
		if (typing) return;
		if (mod && e.key.toLowerCase() === 'z') {
			e.preventDefault();
			if (e.shiftKey) ed.redo();
			else ed.undo();
		} else if (mod && e.key.toLowerCase() === 'y') {
			e.preventDefault();
			ed.redo();
		} else if (mod && e.key.toLowerCase() === 'd' && ed.selection?.kind === 'node') {
			e.preventDefault();
			ed.duplicateNode(ed.selection.id);
		} else if ((e.key === 'Delete' || e.key === 'Backspace') && ed.selection) {
			e.preventDefault();
			ed.removeSelection();
		} else if (e.key === 'Escape') {
			ed.selection = null;
		} else if (!mod && e.key.toLowerCase() === 'f') {
			canvas?.fit();
		}
	}

	// ---- Derived display ----

	const errorsCount = $derived(editor?.validation?.errors.length ?? 0);
	const warningsCount = $derived(editor?.validation?.warnings.length ?? 0);
	const allIssues = $derived(
		editor?.validation
			? [
					...editor.validation.errors.map((i) => ({ ...i, level: 'error' as const })),
					...editor.validation.warnings.map((i) => ({ ...i, level: 'warning' as const }))
				]
			: []
	);
	function selectIssue(i: (typeof allIssues)[number]) {
		if (!editor) return;
		if (i.node_id && editor.node(i.node_id)) editor.selection = { kind: 'node', id: i.node_id };
		else if (i.edge_index !== null && i.edge_index !== undefined && editor.spec.edges[i.edge_index])
			editor.selection = { kind: 'edge', index: i.edge_index };
		else if (i.trigger_id) editor.selection = { kind: 'trigger', id: i.trigger_id };
	}

	const status = $derived(runView.status);
	const runNodes = $derived(status ? Object.entries(status.nodes ?? {}) : []);
	const viewFiles = $derived(
		viewing && status
			? ((status.nodes?.[viewing.node]?.files?.[viewing.port] ?? []) as Record<string, unknown>[])
			: []
	);
</script>

<svelte:window onkeydown={keydown} onbeforeunload={beforeUnload} />

<div class="editor-page">
	{#if loadError}
		<div class="page">
			<a class="back" href="/pipelines"><ion-icon icon={arrowBack}></ion-icon> Pipelines</a>
			<div class="banner danger">
				<ion-icon icon={alertCircle} aria-hidden="true"></ion-icon>
				<div>
					{#if notAvailable}
						<b>This Siesta API has no pipelines.</b> Pipelines need API version 1.2 or later.
					{:else}
						<b>The pipeline could not be opened.</b> {loadError}
					{/if}
				</div>
			</div>
		</div>
	{:else if !editor}
		<div class="loading"><ion-spinner name="crescent"></ion-spinner></div>
	{:else}
		{const ed = $derived(editor)}
		<header class="bar">
			<a class="back" href="/pipelines" title="All pipelines" aria-label="All pipelines">
				<ion-icon icon={arrowBack}></ion-icon>
			</a>
			<input
				class="name"
				value={ed.spec.name}
				aria-label="Pipeline name"
				oninput={(e) => ed.update({ name: e.currentTarget.value }, 'name')}
				spellcheck="false"
			/>
			<div class="status">
				{#if ed.validating && !ed.fresh}
					<span class="chip muted"><ion-spinner name="dots"></ion-spinner>Checking</span>
				{:else if ed.validationError}
					<span class="chip bad" title={ed.validationError}>
						<ion-icon icon={alertCircle}></ion-icon>Not checked
					</span>
				{:else if errorsCount}
					<button
						type="button"
						class="chip bad"
						onclick={() => ((tab = 'problems'), (drawerOpen = true))}
					>
						<ion-icon icon={alertCircle}></ion-icon>{errorsCount} problem{errorsCount === 1
							? ''
							: 's'}
					</button>
				{:else if ed.validation}
					<button
						type="button"
						class={['chip', warningsCount ? 'warn' : 'good']}
						onclick={() => ((tab = 'problems'), (drawerOpen = true))}
					>
						<ion-icon icon={warningsCount ? warning : checkmarkCircle}></ion-icon>{warningsCount
							? `Valid · ${warningsCount} warning${warningsCount === 1 ? '' : 's'}`
							: 'Valid'}
					</button>
				{/if}
				{#if ed.dirty}<span class="chip muted">
						{ed.id ? 'Unsaved changes' : 'Not saved yet'}
					</span>{/if}
			</div>
			<div class="spacer"></div>
			<div class="group">
				<button
					type="button"
					class="icon"
					title="Undo (Ctrl+Z)"
					aria-label="Undo"
					disabled={!ed.canUndo}
					onclick={() => ed.undo()}
				>
					<ion-icon icon={arrowUndoOutline}></ion-icon>
				</button>
				<button
					type="button"
					class="icon"
					title="Redo (Ctrl+Shift+Z)"
					aria-label="Redo"
					disabled={!ed.canRedo}
					onclick={() => ed.redo()}
				>
					<ion-icon icon={arrowRedoOutline}></ion-icon>
				</button>
				<button
					type="button"
					class="icon"
					title="Tidy up the layout"
					aria-label="Tidy up the layout"
					onclick={() => {
						ed.layout();
						void tick().then(() => canvas?.fit());
					}}
				>
					<ion-icon icon={gridOutline}></ion-icon>
				</button>
				<button
					type="button"
					class="icon"
					title="Definition as JSON"
					aria-label="Definition as JSON"
					onclick={() => ((tab = 'json'), (drawerOpen = true))}
				>
					<ion-icon icon={codeSlashOutline}></ion-icon>
				</button>
			</div>
			<ion-toggle
				class="enabled"
				checked={ed.spec.enabled !== false}
				label-placement="start"
				title="Whether the watchdog starts the pipeline on its triggers"
				onionChange={(e: Event) =>
					void setEnabled((e as CustomEvent<{ checked: boolean }>).detail.checked)}
			>
				Enabled
			</ion-toggle>
			<ion-button
				size="small"
				fill="outline"
				onclick={() => void tryRun()}
				disabled={runView.active || errorsCount > 0}
				title="Run the definition as it is, without saving. Conditions remember nothing between such runs."
			>
				<ion-icon slot="start" icon={flaskOutline}></ion-icon>Try
			</ion-button>
			<ion-button
				size="small"
				fill="outline"
				onclick={() => void save()}
				disabled={saving || (!ed.dirty && !!ed.id)}
			>
				<ion-icon slot="start" icon={saveOutline}></ion-icon>{saving ? 'Saving…' : 'Save'}
			</ion-button>
			{#if runView.active}
				<ion-button
					size="small"
					color="danger"
					onclick={() => void runView.cancel()}
					disabled={!runView.task.busy}
				>
					<ion-icon slot="start" icon={stopCircleOutline}></ion-icon>Cancel run
				</ion-button>
			{:else}
				<ion-button
					size="small"
					onclick={() => void runStored()}
					disabled={errorsCount > 0 || saving}
					title={ed.dirty ? 'Save, then run' : 'Run the saved pipeline'}
				>
					<ion-icon slot="start" icon={playOutline}></ion-icon>{ed.dirty ? 'Save & run' : 'Run'}
				</ion-button>
			{/if}
		</header>

		<div class="main">
			<aside class="left">
				<Palette
					catalog={ed.catalog}
					onadd={(op: string) => addOperator(op)}
					ontrigger={addTrigger}
				/>
			</aside>
			<div class="centre">
				<PipelineCanvas
					bind:this={canvas}
					editor={ed}
					run={status}
					onaddoperator={(op: string, at?: { x: number; y: number }) => addOperator(op, at)}
					onaddsource={() => addOperator('source.log')}
				/>
				{#if status}
					<div class="run-pill">
						<StateBadge state={status.state} />
						<span>
							{runView.adhoc ? 'Try-out' : 'Run'} <code>{status.pid?.slice(0, 8) ?? ''}</code>
						</span>
						{#if status.time}<span class="faint">{formatDuration(status.time)}</span>{/if}
						<button
							type="button"
							title="Hide the run"
							aria-label="Hide the run"
							onclick={() => {
								runView.close();
								viewing = null;
							}}
						>
							<ion-icon icon={closeOutline}></ion-icon>
						</button>
					</div>
				{/if}
			</div>
			<aside class="right">
				<Inspector editor={ed} run={status} {pipelines} onview={view} />
			</aside>
		</div>

		<section class={['drawer', { open: drawerOpen }]}>
			<div class="tabs" role="tablist">
				<button
					type="button"
					role="tab"
					aria-selected={tab === 'problems'}
					class={{ on: tab === 'problems' }}
					onclick={() => ((tab = 'problems'), (drawerOpen = true))}
				>
					Problems {#if errorsCount}<span class="count bad">
							{errorsCount}
						</span>{/if}{#if warningsCount}<span class="count warn">{warningsCount}</span>{/if}
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={tab === 'run'}
					class={{ on: tab === 'run' }}
					onclick={() => ((tab = 'run'), (drawerOpen = true))}
				>
					Run {#if status}<StateBadge state={status.state} />{/if}
				</button>
				{#if viewing}
					<button
						type="button"
						role="tab"
						aria-selected={tab === 'output'}
						class={{ on: tab === 'output' }}
						onclick={() => ((tab = 'output'), (drawerOpen = true))}
					>
						Output <code>{viewing.node}.{viewing.port}</code>
					</button>
				{/if}
				<button
					type="button"
					role="tab"
					aria-selected={tab === 'json'}
					class={{ on: tab === 'json' }}
					onclick={() => ((tab = 'json'), (drawerOpen = true))}
				>
					JSON
				</button>
				<div class="spacer"></div>
				<span class="faint keys">Del deletes · Ctrl+Z undoes · F fits · double-click adds</span>
				<button
					type="button"
					class="icon"
					aria-label={drawerOpen ? 'Collapse' : 'Expand'}
					onclick={() => (drawerOpen = !drawerOpen)}
				>
					<ion-icon icon={drawerOpen ? chevronDown : chevronUp}></ion-icon>
				</button>
			</div>
			{#if drawerOpen}
				<div class="pane">
					{#if tab === 'problems'}
						{#if !ed.validation}
							<p class="faint">Not checked yet.</p>
						{:else if !allIssues.length}
							<p class="ok">
								<ion-icon icon={checkmarkCircle}></ion-icon>No problems. {ed.validation.plan.length} stage{ed
									.validation.plan.length === 1
									? ''
									: 's'}: {ed.validation.plan.map((s) => s.join(' ∥ ')).join('  →  ')}
							</p>
						{:else}
							<ul class="problems">
								{#each allIssues as i, k (k)}
									<li>
										<button type="button" class={i.level} onclick={() => selectIssue(i)}>
											<ion-icon icon={i.level === 'error' ? alertCircle : warning}></ion-icon>
											<span class="where">
												{i.node_id ??
													(i.trigger_id
														? `trigger ${i.trigger_id}`
														: i.edge_index !== undefined && i.edge_index !== null
															? `edge ${ed.spec.edges[i.edge_index]?.from ?? i.edge_index} → ${ed.spec.edges[i.edge_index]?.to ?? ''}`
															: 'pipeline')}
											</span>
											<span>
												{#if i.field}<code>{i.field}</code>
												{/if}{i.message}
											</span>
											<span class="code faint">{i.code}</span>
										</button>
									</li>
								{/each}
							</ul>
						{/if}
					{:else if tab === 'run'}
						{#if runView.loadError}
							<p class="bad-text">{runView.loadError}</p>
						{:else if !status && runView.task.busy}
							<p class="faint"><ion-spinner name="dots"></ion-spinner> Starting…</p>
						{:else if !status}
							<p class="faint">
								No run shown. <b>Try</b> runs the definition as it is; <b>Run</b> runs the saved pipeline,
								as its triggers would.
							</p>
						{:else}
							<div class="run-head">
								<StateBadge state={status.state} />
								<span>
									{status.trigger?.type ?? 'manual'}{runView.adhoc ? ' · try-out, not saved' : ''}
								</span>
								<span class="faint">
									started {relativeTime(status.started_at)}{status.time
										? ` · ${formatDuration(status.time)}`
										: ''}
								</span>
								{#if status.pid}<a href="/tasks/{encodeURIComponent(status.pid)}">
										task <code>{status.pid.slice(0, 8)}</code>
									</a>{/if}
							</div>
							{#if status.error || runView.task.error}
								<p class="bad-text">{status.error ?? runView.task.error?.message}</p>
							{/if}
							<div class="stages">
								{#each status.plan as stage, si (si)}
									<div class="stage">
										<span class="stage-n">{si + 1}</span>
										{#each stage as id (id)}
											{const n = $derived(status.nodes[id])}
											<button
												type="button"
												class={['node-chip', `st-${n?.state ?? 'pending'}`]}
												onclick={() => (ed.selection = { kind: 'node', id })}
												title={n?.error ?? n?.reason ?? n?.state}
											>
												<b>{id}</b>
												<span>
													{n?.state ?? 'pending'}{n?.duration
														? ` · ${formatDuration(n.duration)}`
														: ''}
												</span>
											</button>
										{/each}
									</div>
								{/each}
								{#if !status.plan.length && runNodes.length}
									<div class="stage">
										{#each runNodes as [id, n] (id)}
											<span class={['node-chip', `st-${n.state}`]}>
												<b>{id}</b><span>{n.state}</span>
											</span>
										{/each}
									</div>
								{/if}
							</div>
							{#if status.alerts.length}
								<p class="alerts-line">
									<ion-icon icon={warning}></ion-icon>{status.alerts.length} alert{status.alerts
										.length === 1
										? ''
										: 's'} raised · <a href="/pipelines?tab=alerts">see alerts</a>
								</p>
							{/if}
							{#if status.outputs.length}
								<div class="named">
									<b>Results</b>
									{#each status.outputs as o, oi (oi)}
										{const origin = $derived(toText(o.from))}
										{const dot = $derived(origin.indexOf('.'))}
										<button
											type="button"
											class="node-chip"
											disabled={dot < 0}
											onclick={() => view(origin.slice(0, dot), origin.slice(dot + 1))}
										>
											<b>{toText(o.name)}</b><span>{origin}</span>
										</button>
									{/each}
								</div>
							{/if}
						{/if}
					{:else if tab === 'output' && viewing && status?.pid}
						{#key `${status.pid}/${viewing.node}/${viewing.port}`}
							<OutputView
								pid={status.pid}
								node={viewing.node}
								port={viewing.port}
								files={viewFiles}
							/>
						{/key}
					{:else if tab === 'output'}
						<p class="faint">The run is no longer shown.</p>
					{:else if tab === 'json'}
						<div class="json">
							<textarea bind:value={jsonText} spellcheck="false" aria-label="Definition as JSON"
							></textarea>
							<div class="json-actions">
								<ion-button size="small" onclick={applyJson}>Apply</ion-button>
								<ion-button
									size="small"
									fill="outline"
									onclick={() =>
										void navigator.clipboard.writeText(jsonText).then(() => notify.info('Copied.'))}
								>
									<ion-icon slot="start" icon={copyOutline}></ion-icon>Copy
								</ion-button>
								<ion-button
									size="small"
									fill="outline"
									onclick={() =>
										downloadBlob(
											new Blob([jsonText], { type: 'application/json' }),
											`${ed.spec.name.replace(/\W+/g, '_') || 'pipeline'}.json`
										)}
								>
									<ion-icon slot="start" icon={downloadOutline}></ion-icon>Download
								</ion-button>
								{#if jsonError}<span class="bad-text">{jsonError}</span>{/if}
								<span class="faint">
									The same definition the API takes: <code>POST /pipelines/create</code>
								</span>
							</div>
						</div>
					{/if}
				</div>
			{/if}
		</section>
	{/if}
</div>

<style>
	.editor-page {
		height: 100%;
		display: flex;
		flex-direction: column;
		min-height: 0;
	}
	.loading {
		flex: 1;
		display: grid;
		place-items: center;
	}
	.back {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--s-text-2);
		text-decoration: none;
		font-size: 0.88rem;
	}
	.page .back {
		margin-bottom: 14px;
	}
	.bar {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 14px;
		border-bottom: 1px solid var(--s-border);
		background: var(--s-surface);
		flex-wrap: wrap;
	}
	.bar .back {
		width: 32px;
		height: 32px;
		justify-content: center;
		border-radius: 8px;
		font-size: 18px;
	}
	.bar .back:hover {
		background: var(--s-surface-2);
	}
	.name {
		font: inherit;
		font-size: 1.05rem;
		font-weight: 650;
		border: 1px solid transparent;
		background: none;
		color: var(--s-text);
		padding: 4px 8px;
		border-radius: 8px;
		min-width: 120px;
		width: 22ch;
	}
	.name:hover {
		border-color: var(--s-border);
	}
	.name:focus {
		border-color: var(--ion-color-primary);
		outline: none;
	}
	.status {
		display: flex;
		gap: 6px;
		align-items: center;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font: inherit;
		font-size: 0.76rem;
		font-weight: 600;
		padding: 3px 10px;
		border-radius: 999px;
		border: 1px solid var(--s-border);
		background: var(--s-surface-2);
		color: var(--s-text-2);
		white-space: nowrap;
	}
	button.chip {
		cursor: pointer;
	}
	.chip ion-spinner {
		width: 16px;
		height: 12px;
	}
	.chip.good {
		color: var(--ion-color-success);
		border-color: rgba(var(--ion-color-success-rgb), 0.35);
		background: rgba(var(--ion-color-success-rgb), 0.08);
	}
	.chip.warn {
		color: var(--ion-color-warning);
		border-color: rgba(var(--ion-color-warning-rgb), 0.4);
		background: rgba(var(--ion-color-warning-rgb), 0.08);
	}
	.chip.bad {
		color: var(--ion-color-danger);
		border-color: rgba(var(--ion-color-danger-rgb), 0.35);
		background: rgba(var(--ion-color-danger-rgb), 0.08);
	}
	.spacer {
		flex: 1;
	}
	.group {
		display: flex;
		gap: 2px;
		padding-right: 6px;
		border-right: 1px solid var(--s-border);
	}
	button.icon {
		width: 32px;
		height: 32px;
		display: grid;
		place-items: center;
		border: none;
		background: none;
		border-radius: 8px;
		color: var(--s-text-2);
		cursor: pointer;
		font-size: 17px;
	}
	button.icon:hover:not(:disabled) {
		background: var(--s-surface-2);
		color: var(--ion-color-primary);
	}
	button.icon:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.enabled {
		font-size: 0.84rem;
		--track-background-checked: var(--ion-color-success);
	}
	.main {
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-columns: 236px minmax(0, 1fr) 344px;
	}
	.left,
	.right {
		background: var(--s-surface);
		min-height: 0;
	}
	.left {
		border-right: 1px solid var(--s-border);
	}
	.right {
		border-left: 1px solid var(--s-border);
		overflow-y: auto;
	}
	.centre {
		position: relative;
		min-width: 0;
		min-height: 0;
	}
	@media (max-width: 1150px) {
		.main {
			grid-template-columns: 200px minmax(0, 1fr) 300px;
		}
	}
	.run-pill {
		position: absolute;
		top: 12px;
		left: 50%;
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 5px 6px 5px 10px;
		border-radius: 999px;
		background: var(--s-surface);
		border: 1px solid var(--s-border);
		box-shadow: var(--s-shadow);
		font-size: 0.82rem;
	}
	.run-pill button {
		border: none;
		background: none;
		color: var(--s-text-3);
		cursor: pointer;
		display: grid;
		place-items: center;
		font-size: 16px;
		border-radius: 50%;
		width: 24px;
		height: 24px;
	}
	.run-pill button:hover {
		background: var(--s-surface-2);
	}
	.drawer {
		border-top: 1px solid var(--s-border);
		background: var(--s-surface);
		display: flex;
		flex-direction: column;
	}
	.drawer.open {
		height: 290px;
	}
	.tabs {
		display: flex;
		align-items: center;
		gap: 2px;
		padding: 0 8px;
		border-bottom: 1px solid var(--s-border);
		min-height: 38px;
	}
	.tabs [role='tab'] {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font: inherit;
		font-size: 0.82rem;
		font-weight: 600;
		border: none;
		background: none;
		color: var(--s-text-2);
		padding: 9px 12px;
		border-bottom: 2px solid transparent;
		cursor: pointer;
		margin-bottom: -1px;
	}
	.tabs [role='tab'].on {
		color: var(--ion-color-primary);
		border-bottom-color: var(--ion-color-primary);
	}
	.count {
		font-size: 0.68rem;
		padding: 0 6px;
		border-radius: 999px;
		color: #fff;
	}
	.count.bad {
		background: var(--ion-color-danger);
	}
	.count.warn {
		background: var(--ion-color-warning);
	}
	.keys {
		font-size: 0.72rem;
		margin-right: 8px;
	}
	.pane {
		flex: 1;
		overflow: auto;
		padding: 10px 16px 14px;
		min-height: 0;
	}
	.pane p {
		margin: 4px 0;
		font-size: 0.86rem;
	}
	.ok {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.ok ion-icon {
		color: var(--ion-color-success);
		font-size: 18px;
	}
	.bad-text {
		color: var(--ion-color-danger);
		font-size: 0.84rem;
	}
	.problems {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.problems button {
		display: grid;
		grid-template-columns: 18px minmax(120px, 14rem) 1fr auto;
		gap: 10px;
		align-items: baseline;
		width: 100%;
		text-align: left;
		font: inherit;
		font-size: 0.84rem;
		border: none;
		background: none;
		color: var(--s-text);
		padding: 6px 6px;
		border-radius: 6px;
		cursor: pointer;
	}
	.problems button:hover {
		background: var(--s-surface-2);
	}
	.problems .error ion-icon {
		color: var(--ion-color-danger);
	}
	.problems .warning ion-icon {
		color: var(--ion-color-warning);
	}
	.where {
		font-family: var(--s-font-mono);
		font-size: 0.76rem;
		color: var(--s-text-2);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.code {
		font-family: var(--s-font-mono);
		font-size: 0.72rem;
	}
	.run-head {
		display: flex;
		align-items: center;
		gap: 12px;
		font-size: 0.86rem;
		margin-bottom: 10px;
	}
	.stages {
		display: flex;
		gap: 18px;
		flex-wrap: wrap;
		align-items: flex-start;
	}
	.stage {
		display: flex;
		flex-direction: column;
		gap: 6px;
		position: relative;
	}
	.stage-n {
		font-size: 0.68rem;
		font-weight: 700;
		color: var(--s-text-3);
		text-transform: uppercase;
	}
	.stage-n::before {
		content: 'Stage ';
	}
	.node-chip {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		font: inherit;
		text-align: left;
		padding: 5px 10px;
		border-radius: 8px;
		border: 1px solid var(--s-border);
		border-left: 4px solid var(--st, var(--s-border));
		background: var(--s-surface-2);
		color: var(--s-text);
		cursor: pointer;
		min-width: 130px;
	}
	.node-chip b {
		font-size: 0.82rem;
	}
	.node-chip span {
		font-size: 0.72rem;
		color: var(--s-text-2);
	}
	.node-chip.st-completed {
		--st: var(--ion-color-success);
	}
	.node-chip.st-failed {
		--st: var(--ion-color-danger);
	}
	.node-chip.st-running {
		--st: var(--ion-color-primary);
	}
	.node-chip.st-skipped,
	.node-chip.st-cancelled {
		--st: var(--ion-color-medium);
		opacity: 0.7;
	}
	.alerts-line {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-top: 12px !important;
	}
	.alerts-line ion-icon {
		color: var(--ion-color-warning);
	}
	.named {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		margin-top: 12px;
		font-size: 0.84rem;
	}
	.json {
		display: flex;
		flex-direction: column;
		gap: 8px;
		height: 100%;
	}
	.json textarea {
		flex: 1;
		min-height: 150px;
		font-family: var(--s-font-mono);
		font-size: 0.78rem;
		border: 1px solid var(--s-border);
		border-radius: 8px;
		padding: 10px;
		background: var(--s-surface-sunken);
		color: var(--s-text);
		resize: none;
	}
	.json-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 0.8rem;
		flex-wrap: wrap;
	}
</style>
