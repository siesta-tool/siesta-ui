<script lang="ts">
	import { invalidWhen } from '#lib/util/invalid.js';
	import { onDestroy } from 'svelte';
	import {
		checkmarkCircle,
		cloudUploadOutline,
		documentTextOutline,
		playOutline,
		radioOutline,
		refreshOutline,
		trashOutline
	} from 'ionicons/icons';
	import { REQUEST_FIELDS } from '#lib/api/forms.js';
	import { api, unwrap, type Schema } from '#lib/api/index.js';
	import RunStatus from '#lib/components/RunStatus.svelte';
	import SchemaForm from '#lib/components/SchemaForm.svelte';
	import { buildBody, rawValues } from '#lib/features/form/values.js';
	import MappingEditor from '#lib/features/indexing/MappingEditor.svelte';
	import {
		formatOf,
		mappingProblems,
		mappingToRequest,
		sniffFile,
		suggestMapping,
		type LogFormat,
		type Mapping
	} from '#lib/features/indexing/sniff.js';
	import { metadata } from '#lib/features/logs/metadata.svelte.js';
	import { fieldErrorsOf, runQuiet, TaskRun } from '#lib/features/run.svelte.js';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { notify } from '#lib/stores/notify.js';
	import { formatDateTime, formatDuration } from '#lib/util/format.js';
	import { poll } from '#lib/util/poll.js';
	import { toText } from '#lib/util/text.js';

	type Mode = 'file' | 'stream';
	let mode = $state<Mode>('file');

	const runSpecs = REQUEST_FIELDS.indexing_run ?? [];
	const ADVANCED = ['lookback', 'trace_level_fields', 'timestamp_fields', 'composite_separator'];
	const advancedSpecs = runSpecs.filter((s) => ADVANCED.includes(s.name));
	/** The UI's own default lookback; the backend's is 7d. Sent explicitly with every run. */
	const DEFAULT_LOOKBACK = '365d';
	let advanced = $state({ ...rawValues(advancedSpecs), lookback: DEFAULT_LOOKBACK });
	const advancedHints = { lookback: { placeholder: `default: ${DEFAULT_LOOKBACK}` } };
	const lookback = () => toText(advanced.lookback, '').trim() || DEFAULT_LOOKBACK;

	const upload = new TaskRun('indexing_upload');
	const index = new TaskRun('indexing_run');
	const stream = new TaskRun('indexing_run');
	onDestroy(() => [upload, index, stream].forEach((r) => r.dispose()));

	// ---- Target log ----
	let namespace = $state(logContext.namespace || 'siesta');
	let logName = $state('');
	let clearExisting = $state(false);
	const existingLogs = $derived(
		logContext.namespaces.find((n) => n.name === namespace)?.logs ?? []
	);
	const exists = $derived(existingLogs.includes(logName.trim()));
	const nameError = $derived(
		logName.trim() && !/^[\w.-]+$/.test(logName.trim())
			? 'Use letters, digits, "_", "-" and "."'
			: null
	);

	// ---- File and mapping ----
	let file = $state.raw<File | null>(null);
	let format = $state<LogFormat>('csv');
	let columns = $state<string[]>([]);
	let mapping = $state<Mapping>(suggestMapping('csv', []));
	let dragging = $state(false);
	let fileError = $state<string | null>(null);

	async function choose(f: File | null | undefined) {
		fileError = null;
		if (!f) return;
		const fmt = formatOf(f.name);
		if (!fmt) {
			fileError = 'Siesta reads .csv, .xes and .json files.';
			return;
		}
		file = f;
		format = fmt;
		const sniffed = await sniffFile(f);
		columns = sniffed.columns;
		mapping = suggestMapping(fmt, sniffed.columns);
		if (!logName.trim()) logName = f.name.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_');
	}

	function onDrop(e: DragEvent) {
		e.preventDefault();
		dragging = false;
		void choose(e.dataTransfer?.files[0]);
	}

	const size = (n: number) =>
		n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;

	// ---- Pending batches ----
	let batches = $state<Schema<'PendingBatch'>[]>([]);
	let batchesFor = $state('');
	let deleting = $state<string | null>(null);

	async function loadBatches() {
		const log = logName.trim();
		const key = `${namespace}/${log}`;
		if (!log || nameError) {
			batches = [];
			batchesFor = '';
			return;
		}
		try {
			const res = await unwrap(
				api.GET('/indexing/batches', {
					params: { query: { log_name: log, storage_namespace: namespace } }
				})
			);
			if (`${namespace}/${logName.trim()}` === key) {
				batches = res.batches;
				batchesFor = key;
			}
		} catch {
			batches = [];
			batchesFor = key;
		}
	}

	let batchTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		void namespace;
		void logName;
		clearTimeout(batchTimer);
		batchTimer = setTimeout(() => void loadBatches(), 300);
		return () => clearTimeout(batchTimer);
	});

	const pendingFormats = $derived([
		...new Set(batches.map((b) => formatOf(b.batch)).filter((f): f is LogFormat => !!f))
	]);

	// Without a file, the mapping is for the format of the pending batches.
	$effect(() => {
		if (!file && pendingFormats.length && !pendingFormats.includes(format)) {
			format = pendingFormats[0];
			mapping = suggestMapping(format, []);
		}
	});

	async function deleteBatch(batch: string) {
		deleting = batch;
		try {
			await runQuiet('indexing_delete_batch', {
				query: { batch, log_name: logName.trim(), storage_namespace: namespace }
			});
			notify.info(`Removed ${batch}`);
		} catch (e) {
			notify.error(e, 'Could not remove the batch');
		} finally {
			deleting = null;
			void loadBatches();
		}
	}

	// ---- Running ----
	let problems = $state<string[]>([]);
	let advancedErrors = $state<Record<string, string>>({});
	let lastIndexed = $state<{
		ns: string;
		log: string;
		batches: number;
		time: number | null;
	} | null>(null);

	function runBody(extra: Record<string, unknown>) {
		const built = buildBody(advancedSpecs, advanced);
		if (!built.ok) {
			advancedErrors = built.errors;
			return null;
		}
		advancedErrors = {};
		return {
			log_name: logName.trim(),
			storage_namespace: namespace,
			field_mappings: { [format]: mappingToRequest(mapping) },
			...built.body,
			lookback: lookback(),
			...extra
		};
	}

	function check(): boolean {
		problems = [
			...(logName.trim() ? [] : ['Name the log']),
			...(nameError ? [nameError] : []),
			...mappingProblems(mapping)
		];
		return problems.length === 0;
	}

	async function doUpload(): Promise<boolean> {
		if (!file) return false;
		const r = await upload.start({
			form: {
				log_file: file,
				log_name: logName.trim(),
				storage_namespace: namespace,
				clear_existing: clearExisting
			}
		});
		void loadBatches();
		return r !== null;
	}

	async function uploadOnly() {
		problems = logName.trim() && !nameError ? [] : [nameError ?? 'Name the log'];
		if (problems.length || !file) return;
		if (await doUpload()) {
			notify.success(`Uploaded ${file.name}; index it to make it available`);
			file = null;
			clearExisting = false;
		}
	}

	async function uploadAndIndex() {
		if (!check()) return;
		const body = runBody({});
		if (!body) return;
		if (file && !(await doUpload())) return;
		file = null;
		clearExisting = false;
		await runIndex(body);
	}

	async function runIndex(body = runBody({})) {
		if (!body || !check()) return;
		const r = await index.start({ body });
		void loadBatches();
		if (r?.kind === 'json') {
			const ns = body.storage_namespace;
			const log = body.log_name;
			lastIndexed = {
				ns,
				log,
				batches: r.data.batches?.length ?? 0,
				time: r.data.time === null || r.data.time === undefined ? null : Number(r.data.time)
			};
			metadata.invalidate(ns, log);
			await logContext.refresh();
			logContext.select(ns, log);
		}
	}

	// ---- Streaming ----
	let topic = $state('');
	let offsets = $state('earliest');
	let streamClear = $state(false);
	let streamMapping = $state<Mapping>(suggestMapping('json', []));
	let activeStreams = $state<string[] | null>(null);

	const streamPoller = poll(
		async () => {
			if (mode !== 'stream') return;
			const s = await unwrap(api.GET('/system/status'));
			activeStreams = s.spark.active_streams ?? [];
		},
		() => 10_000
	);
	onDestroy(() => streamPoller.stop());
	$effect(() => {
		if (mode === 'stream') void streamPoller.now();
	});

	async function startStream() {
		problems = [
			...(logName.trim() ? [] : ['Name the log']),
			...(nameError ? [nameError] : []),
			...mappingProblems(streamMapping)
		];
		if (problems.length) return;
		const built = buildBody(advancedSpecs, advanced);
		if (!built.ok) {
			advancedErrors = built.errors;
			return;
		}
		const body = {
			log_name: logName.trim(),
			storage_namespace: namespace,
			enable_streaming: true,
			kafka_topic: topic.trim() || logName.trim(),
			kafka_starting_offsets: offsets,
			clear_existing: streamClear,
			field_mappings: { json: mappingToRequest(streamMapping) },
			...built.body,
			lookback: lookback()
		};
		const r = await stream.start({ body });
		if (r) {
			notify.success(`Streaming ${body.kafka_topic} into ${body.log_name}`);
			void streamPoller.now();
			void logContext.refresh();
		}
	}

	const value = (e: Event) => toText((e as CustomEvent<{ value: unknown }>).detail.value, '');
	const indexErrors = $derived(fieldErrorsOf(index.error));
</script>

<div class="page">
	<div class="page-head">
		<div>
			<h1>Indexing</h1>
			<p>Add events to a log. Every other request reads the indexes built here.</p>
		</div>
		<ion-segment class="mode" value={mode} onionChange={(e: Event) => (mode = value(e) as Mode)}>
			<ion-segment-button value="file" layout="icon-start">
				<ion-icon icon={documentTextOutline}></ion-icon><ion-label>File</ion-label>
			</ion-segment-button>
			<ion-segment-button value="stream" layout="icon-start">
				<ion-icon icon={radioOutline}></ion-icon><ion-label>Kafka stream</ion-label>
			</ion-segment-button>
		</ion-segment>
	</div>

	<div class="layout">
		<div class="main">
			<div class="card">
				<div class="card-head"><h2>Log</h2></div>
				<div class="target">
					<ion-input
						label="Namespace"
						label-placement="stacked"
						fill="outline"
						value={namespace}
						onionInput={(e: Event) => (namespace = value(e).trim())}
					></ion-input>
					<ion-input
						label="Log name"
						label-placement="stacked"
						fill="outline"
						placeholder="e.g. orders"
						value={logName}
						{@attach invalidWhen(!!nameError)}
						error-text={nameError ?? undefined}
						helper-text={logName.trim() && !nameError
							? exists
								? 'Adds to this existing log'
								: 'A new log'
							: undefined}
						onionInput={(e: Event) => (logName = value(e))}
					></ion-input>
				</div>
				{#if existingLogs.length}
					<div class="existing">
						<span class="faint">Existing logs:</span>
						{#each existingLogs as l (l)}
							<button
								type="button"
								class={['pick', { on: l === logName.trim() }]}
								onclick={() => (logName = l)}
							>
								{l}
							</button>
						{/each}
					</div>
				{/if}
			</div>

			{#if mode === 'file'}
				<div class="card">
					<div class="card-head"><h2>File</h2></div>
					<label
						class={['drop', { dragging, chosen: !!file }]}
						ondragover={(e) => {
							e.preventDefault();
							dragging = true;
						}}
						ondragleave={() => (dragging = false)}
						ondrop={onDrop}
					>
						<input
							type="file"
							accept=".csv,.xes,.json"
							onchange={(e) => void choose(e.currentTarget.files?.[0])}
						/>
						<ion-icon icon={file ? checkmarkCircle : cloudUploadOutline} aria-hidden="true"
						></ion-icon>
						{#if file}
							<b>{file.name}</b>
							<span class="faint">
								{format.toUpperCase()} · {size(file.size)}{columns.length
									? ` · ${columns.length} fields found`
									: ''} · click to choose another
							</span>
						{:else}
							<b>Drop a log file here, or click to choose one</b>
							<span class="faint">
								CSV with a header row, XES, or JSON (an array or one event per line)
							</span>
						{/if}
					</label>
					{#if fileError}<p class="error">{fileError}</p>{/if}
					{#if file && exists}
						<ion-toggle
							class="clear"
							checked={clearExisting}
							label-placement="end"
							justify="start"
							onionChange={(e: Event) =>
								(clearExisting = (e as CustomEvent<{ checked: boolean }>).detail.checked)}
						>
							Replace the log: delete everything stored for <b>{logName.trim()}</b> first
						</ion-toggle>
					{/if}
				</div>
			{/if}

			<div class="card">
				<div class="card-head">
					<h2>Field mapping</h2>
					{#if mode === 'file' && !file}
						<ion-select
							class="format"
							aria-label="Format"
							interface="popover"
							value={format}
							onionChange={(e: Event) => {
								format = value(e) as LogFormat;
								mapping = suggestMapping(format, []);
							}}
						>
							<ion-select-option value="csv">CSV</ion-select-option>
							<ion-select-option value="xes">XES</ion-select-option>
							<ion-select-option value="json">JSON</ion-select-option>
						</ion-select>
					{:else}
						<span class="sub">{mode === 'stream' ? 'JSON messages' : format.toUpperCase()}</span>
					{/if}
				</div>
				{#if mode === 'file'}
					<MappingEditor bind:mapping {columns} />
				{:else}
					<MappingEditor bind:mapping={streamMapping} columns={[]} />
				{/if}
				<div class="advanced">
					<SchemaForm
						specs={advancedSpecs}
						bind:values={advanced}
						errors={{ ...indexErrors, ...advancedErrors }}
						primary={[]}
						hints={advancedHints}
						moreLabel="Indexing options"
					/>
				</div>
			</div>

			{#if mode === 'stream'}
				<div class="card">
					<div class="card-head"><h2>Stream</h2></div>
					<div class="target">
						<ion-input
							label="Kafka topic"
							label-placement="stacked"
							fill="outline"
							placeholder={logName.trim() || 'the log name'}
							value={topic}
							helper-text="Created if missing"
							onionInput={(e: Event) => (topic = value(e))}
						></ion-input>
						<ion-select
							label="Start from"
							label-placement="stacked"
							fill="outline"
							interface="popover"
							value={offsets}
							onionChange={(e: Event) => (offsets = value(e))}
						>
							<ion-select-option value="earliest">Events already in the topic</ion-select-option>
							<ion-select-option value="latest">New events only</ion-select-option>
						</ion-select>
					</div>
					<ion-toggle
						class="clear"
						checked={streamClear}
						label-placement="end"
						justify="start"
						onionChange={(e: Event) =>
							(streamClear = (e as CustomEvent<{ checked: boolean }>).detail.checked)}
					>
						Delete everything stored for the log first
					</ion-toggle>
					<p class="faint note">
						Applies to the first run of a log; later runs resume where the last one stopped. Events
						can be queried about half a minute after they arrive.
					</p>
				</div>
			{/if}

			{#if problems.length}
				<div class="banner warning" role="alert">
					<ul>
						{#each problems as p (p)}<li>{p}</li>{/each}
					</ul>
				</div>
			{/if}

			<div class="actions">
				{#if mode === 'file'}
					<ion-button
						onclick={() => void uploadAndIndex()}
						disabled={upload.busy || index.busy || (!file && !batches.length)}
					>
						<ion-icon slot="start" icon={playOutline}></ion-icon>
						{file || !batches.length
							? 'Upload and index'
							: `Index ${batches.length} waiting ${batches.length === 1 ? 'file' : 'files'}`}
					</ion-button>
					{#if file}
						<ion-button
							fill="outline"
							onclick={() => void uploadOnly()}
							disabled={upload.busy || index.busy}
						>
							<ion-icon slot="start" icon={cloudUploadOutline}></ion-icon>Upload only
						</ion-button>
					{/if}
				{:else}
					<ion-button onclick={() => void startStream()} disabled={stream.busy}>
						<ion-icon slot="start" icon={radioOutline}></ion-icon>Start streaming
					</ion-button>
				{/if}
			</div>

			{#if mode === 'file'}
				<RunStatus run={upload} label="Upload" />
				<RunStatus run={index} label="Indexing" />
				{#if lastIndexed && index.phase === 'done'}
					<div class="card done">
						<ion-icon icon={checkmarkCircle} aria-hidden="true"></ion-icon>
						<div>
							<b>{lastIndexed.log} is indexed</b>
							<div class="muted">
								{lastIndexed.batches}
								{lastIndexed.batches === 1 ? 'file' : 'files'}{lastIndexed.time !== null
									? ` in ${formatDuration(lastIndexed.time)}`
									: ''}.
								<a
									href="/logs/{encodeURIComponent(lastIndexed.ns)}/{encodeURIComponent(
										lastIndexed.log
									)}"
								>
									Open the log
								</a>
								· <a href="/querying">Query it</a>
								· <a href="/mining">Mine it</a>
							</div>
						</div>
					</div>
				{/if}
			{:else}
				<RunStatus run={stream} label="Starting the stream" />
			{/if}
		</div>

		<aside>
			{#if mode === 'file'}
				<div class="card">
					<div class="card-head">
						<h2>Waiting to be indexed</h2>
						<ion-button
							size="small"
							fill="clear"
							title="Refresh"
							onclick={() => void loadBatches()}
						>
							<ion-icon slot="icon-only" icon={refreshOutline}></ion-icon>
						</ion-button>
					</div>
					{#if !logName.trim()}
						<div class="empty">Name a log to see its uploaded files.</div>
					{:else if batchesFor && !batches.length}
						<div class="empty">No files are waiting for <b>{logName.trim()}</b>.</div>
					{:else}
						<ol class="batches">
							{#each batches as b, i (b.batch)}
								<li>
									<span class="n">{i + 1}</span>
									<span class="name">
										<code title={b.batch}>{b.batch.replace(/^\d+_/, '')}</code>
										<span class="faint">uploaded {formatDateTime(b.uploaded_at)}</span>
									</span>
									<ion-button
										size="small"
										fill="clear"
										color="danger"
										title="Remove this file"
										disabled={deleting !== null}
										onclick={() => void deleteBatch(b.batch)}
									>
										{#if deleting === b.batch}<ion-spinner name="crescent"
											></ion-spinner>{:else}<ion-icon slot="icon-only" icon={trashOutline}
											></ion-icon>{/if}
									</ion-button>
								</li>
							{/each}
						</ol>
						<p class="faint note">
							A run indexes these, oldest first. Remove a file that cannot be indexed.
						</p>
					{/if}
				</div>
			{:else}
				<div class="card">
					<div class="card-head">
						<h2>Active streams</h2>
						<ion-button
							size="small"
							fill="clear"
							title="Refresh"
							onclick={() => void streamPoller.now()}
						>
							<ion-icon slot="icon-only" icon={refreshOutline}></ion-icon>
						</ion-button>
					</div>
					{#if activeStreams === null}
						<div class="empty">Loading…</div>
					{:else if !activeStreams.length}
						<div class="empty">No stream is running.</div>
					{:else}
						<ul class="streams">
							{#each activeStreams as s (s)}<li>
									<span class="live"></span><code>{s}</code>
								</li>{/each}
						</ul>
					{/if}
				</div>
			{/if}
			<div class="card tips">
				<h2>How indexing works</h2>
				<ul class="muted">
					<li>Uploaded files wait until the next indexing run, which indexes all of them.</li>
					<li>
						To add events later, upload a file with only the new ones under the same log name.
					</li>
					<li>Uploading the same events again stores them twice; replace the log to start over.</li>
					<li>A file is indexed completely or not at all.</li>
				</ul>
			</div>
		</aside>
	</div>
</div>

<style>
	.mode {
		width: 360px;
	}
	.layout {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 360px;
		gap: 16px;
		align-items: start;
	}
	@media (max-width: 1100px) {
		.layout {
			grid-template-columns: 1fr;
		}
	}
	.main,
	aside {
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-width: 0;
	}
	.target {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
		gap: 14px;
	}
	.target ion-input,
	.target ion-select {
		--border-radius: 8px;
	}
	.existing {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
		margin-top: 12px;
		font-size: 0.82rem;
	}
	.pick {
		font: inherit;
		padding: 2px 10px;
		border-radius: 999px;
		border: 1px solid var(--s-border);
		background: var(--s-surface-2);
		color: var(--s-text);
		cursor: pointer;
	}
	.pick.on,
	.pick:hover {
		border-color: var(--ion-color-primary);
		color: var(--ion-color-primary);
	}
	.drop {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		padding: 28px 16px;
		border: 2px dashed var(--s-border);
		border-radius: 12px;
		background: var(--s-surface-2);
		cursor: pointer;
		text-align: center;
		transition:
			border-color 0.15s,
			background 0.15s;
	}
	.drop:hover,
	.drop.dragging {
		border-color: var(--ion-color-primary);
		background: rgba(var(--ion-color-primary-rgb), 0.05);
	}
	.drop.chosen {
		border-style: solid;
	}
	.drop input {
		display: none;
	}
	.drop ion-icon {
		font-size: 32px;
		color: var(--ion-color-primary);
	}
	.drop span {
		font-size: 0.82rem;
	}
	.clear {
		margin-top: 14px;
		font-size: 0.9rem;
	}
	.format {
		max-width: 120px;
		font-weight: 600;
	}
	.advanced {
		margin-top: 4px;
	}
	.actions {
		display: flex;
		gap: 10px;
	}
	.error {
		color: var(--ion-color-danger);
		font-size: 0.85rem;
		margin: 8px 0 0;
	}
	.banner {
		margin: 0;
	}
	.banner ul {
		margin: 0;
		padding-left: 18px;
	}
	.note {
		font-size: 0.8rem;
		margin: 10px 0 0;
	}
	.done {
		display: flex;
		gap: 12px;
		align-items: flex-start;
		border-color: rgba(var(--ion-color-success-rgb), 0.4);
	}
	.done ion-icon {
		font-size: 24px;
		color: var(--ion-color-success);
	}
	.batches {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.batches li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 4px;
		border-bottom: 1px solid var(--s-border);
	}
	.batches .n {
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: var(--s-surface-sunken);
		display: grid;
		place-items: center;
		font-size: 0.75rem;
		flex: none;
	}
	.batches .name {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 0;
		font-size: 0.85rem;
	}
	.batches code {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.batches .faint {
		font-size: 0.76rem;
	}
	.batches ion-spinner {
		width: 16px;
		height: 16px;
	}
	.streams {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.streams li {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 0;
	}
	.live {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--ion-color-success);
		box-shadow: 0 0 0 3px rgba(var(--ion-color-success-rgb), 0.2);
	}
	.tips h2 {
		margin-bottom: 8px;
	}
	.tips ul {
		margin: 0;
		padding-left: 18px;
		font-size: 0.84rem;
		line-height: 1.55;
	}
</style>
