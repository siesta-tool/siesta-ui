<script lang="ts">
	import { codeDownloadOutline, documentOutline, downloadOutline } from 'ionicons/icons';
	import { downloadBlob, mediaKind, type TaskResult } from '#lib/api/results.js';
	import { parseCsv } from '#lib/util/csv.js';
	import { formatDuration, formatNumber } from '#lib/util/format.js';
	import { toText } from '#lib/util/text.js';
	import DataTable from './DataTable.svelte';

	let { result, name = 'result' }: { result: TaskResult<unknown>; name?: string } = $props();

	const EXT: Record<string, string> = {
		'application/json': 'json',
		'text/csv': 'csv',
		'image/png': 'png',
		'text/html': 'html',
		'application/octet-stream': 'bin'
	};

	const kind = $derived(result.kind === 'json' ? 'json' : mediaKind(result.mediaType));
	const filename = $derived(
		(result.kind === 'file' && result.filename) ||
			`${name}.${EXT[result.mediaType.split(';')[0]] ?? 'dat'}`
	);

	/** Top-level fields of a JSON result that hold rows (arrays of objects), and the scalars. */
	const json = $derived.by(() => {
		if (result.kind !== 'json' || typeof result.data !== 'object' || result.data === null)
			return null;
		const data = result.data as Record<string, unknown>;
		const tables: [string, Record<string, unknown>[]][] = [];
		const scalars: [string, unknown][] = [];
		for (const [k, v] of Object.entries(data)) {
			if (
				Array.isArray(v) &&
				v.length &&
				v.every((x) => typeof x === 'object' && x !== null && !Array.isArray(x))
			) {
				tables.push([k, v as Record<string, unknown>[]]);
			} else if (k !== 'code' && (v === null || typeof v !== 'object')) {
				scalars.push([k, v]);
			}
		}
		return { tables, scalars };
	});

	let tab = $state<string | null>(null);
	const activeTable = $derived(json?.tables.find(([k]) => k === tab) ?? json?.tables[0] ?? null);

	let url = $state<string | null>(null);
	$effect(() => {
		if (result.kind !== 'file' || !(kind === 'image' || kind === 'html')) return;
		const u = URL.createObjectURL(result.blob);
		url = u;
		return () => URL.revokeObjectURL(u);
	});

	let text = $state<string | null>(null);
	$effect(() => {
		text = null;
		if (result.kind === 'file' && (kind === 'csv' || kind === 'text')) {
			const blob = result.blob;
			void blob.text().then((t) => (text = t));
		}
	});
	const csv = $derived(kind === 'csv' && text !== null ? parseCsv(text) : null);

	function download() {
		const blob =
			result.kind === 'file'
				? result.blob
				: new Blob([JSON.stringify(result.data, null, 2)], { type: 'application/json' });
		downloadBlob(blob, filename);
	}

	/** `time` is a duration in seconds in every Siesta response that has it. */
	function scalar(key: string, v: unknown): string {
		if (key === 'time' && Number.isFinite(Number(v))) return formatDuration(Number(v));
		if (typeof v === 'number' && !Number.isInteger(v)) return v.toFixed(4);
		return toText(v);
	}

	const size = (n: number) =>
		n < 1024
			? `${n} B`
			: n < 1048576
				? `${(n / 1024).toFixed(1)} KB`
				: `${(n / 1048576).toFixed(1)} MB`;
</script>

<div class="viewer">
	<div class="bar">
		<span class="type">
			<code>{result.mediaType.split(';')[0]}</code>{#if result.kind === 'file'}
				· {size(result.blob.size)}{/if}
		</span>
		<ion-button size="small" fill="outline" onclick={download}>
			<ion-icon slot="start" icon={downloadOutline}></ion-icon>Download
		</ion-button>
	</div>

	{#if json}
		{#if json.scalars.length}
			<dl class="scalars">
				{#each json.scalars as [k, v] (k)}
					<div>
						<dt>{k}</dt>
						<dd>{scalar(k, v)}</dd>
					</div>
				{/each}
			</dl>
		{/if}
		{#if json.tables.length > 1}
			<ion-segment
				value={activeTable?.[0]}
				onionChange={(e: Event) =>
					(tab = String((e as CustomEvent<{ value: unknown }>).detail.value))}
			>
				{#each json.tables as [k, rows] (k)}
					<ion-segment-button value={k}>
						<ion-label>{k} ({rows.length})</ion-label>
					</ion-segment-button>
				{/each}
			</ion-segment>
		{/if}
		{#if activeTable}
			<DataTable rows={activeTable[1]} />
		{/if}
		<details>
			<summary>Raw JSON</summary>
			<pre>{JSON.stringify(result.kind === 'json' ? result.data : null, null, 2)}</pre>
		</details>
	{:else if result.kind === 'json'}
		<pre>{JSON.stringify(result.data, null, 2)}</pre>
	{:else if kind === 'image' && url}
		<div class="image"><img src={url} alt={filename} /></div>
	{:else if kind === 'html' && url}
		<!-- Generated HTML runs scripts in an opaque origin: no access to the UI or its storage. -->
		<iframe src={url} title={filename} sandbox="allow-scripts"></iframe>
	{:else if csv}
		{#if csv.truncated}<p class="faint">
				Showing the first {formatNumber(csv.rows.length)} rows. Download the file for all of them.
			</p>{/if}
		<DataTable rows={csv.rows} columns={csv.columns} />
	{:else if kind === 'text' && text !== null}
		<pre>{text}</pre>
	{:else if kind === 'binary'}
		<div class="file">
			<ion-icon icon={result.mediaType.includes('octet') ? codeDownloadOutline : documentOutline}
			></ion-icon>
			<div>
				<b>{filename}</b>
				<div class="faint">A file to open in a process-mining tool.</div>
			</div>
		</div>
	{/if}
</div>

<style>
	.viewer {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.bar {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	.type {
		color: var(--s-text-2);
		font-size: 0.82rem;
	}
	.scalars {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin: 0;
	}
	.scalars div {
		padding: 8px 14px;
		border-radius: 10px;
		background: var(--s-surface-2);
		border: 1px solid var(--s-border);
	}
	.scalars dt {
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--s-text-2);
	}
	.scalars dd {
		margin: 2px 0 0;
		font-weight: 650;
	}
	pre {
		margin: 0;
		padding: 14px;
		border-radius: 10px;
		background: var(--s-surface-sunken);
		font-family: var(--s-font-mono);
		font-size: 0.8rem;
		max-height: 480px;
		overflow: auto;
	}
	details summary {
		cursor: pointer;
		color: var(--s-text-2);
		font-size: 0.85rem;
		margin-bottom: 8px;
	}
	.image {
		background: #fff;
		border-radius: 10px;
		padding: 12px;
		overflow: auto;
	}
	.image img {
		max-width: 100%;
		display: block;
		margin: 0 auto;
	}
	iframe {
		width: 100%;
		height: 640px;
		border: 1px solid var(--s-border);
		border-radius: 10px;
		background: #fff;
	}
	.file {
		display: flex;
		gap: 14px;
		align-items: center;
		padding: 18px;
		border: 1px dashed var(--s-border);
		border-radius: 10px;
	}
	.file ion-icon {
		font-size: 32px;
		color: var(--ion-color-primary);
	}
</style>
