<!-- An output of a node of a run, fetched from /pipelines/output and shown like a task result. -->
<script lang="ts">
	import { toText } from '#lib/util/text.js';
	import type { TaskResult } from '#lib/api/index.js';
	import ResultViewer from '#lib/components/ResultViewer.svelte';
	import { fetchOutput } from './api';

	let {
		pid,
		node,
		port,
		files = []
	}: {
		pid: string;
		node: string;
		port: string;
		/** The stored files of the output, from the run record: `{path, media_type}`. */
		files?: Record<string, unknown>[];
	} = $props();

	let file = $state(0);
	let result = $state.raw<TaskResult<unknown> | null>(null);
	let error = $state<string | null>(null);
	let loading = $state(false);

	const KINDS: Record<string, string> = {
		'text/csv': 'Table',
		'application/json': 'JSON',
		'image/png': 'Image',
		'text/html': 'Interactive',
		'application/octet-stream': 'Model file'
	};
	const labelOf = (f: Record<string, unknown>, i: number) => {
		const mt = toText(f.media_type);
		const path = toText(f.path);
		return KINDS[mt] ?? (path.split('.').pop()?.toUpperCase() || `File ${i + 1}`);
	};

	$effect(() => {
		const key = { pid, node, port, file };
		const isTable = toText(files[file]?.media_type) === 'text/csv';
		loading = true;
		error = null;
		let stale = false;
		fetchOutput(key.pid, key.node, key.port, { file: key.file, asJson: isTable })
			.then((r) => {
				if (stale) return;
				// The rows or content of a JSON answer are under `data`.
				if (r.kind === 'json' && r.data && typeof r.data === 'object' && 'data' in r.data) {
					const data = r.data.data;
					result = { ...r, data: Array.isArray(data) ? { rows: data } : data };
				} else result = r;
			})
			.catch((e: unknown) => {
				if (!stale) error = e instanceof Error ? e.message : String(e);
			})
			.finally(() => {
				if (!stale) loading = false;
			});
		return () => {
			stale = true;
		};
	});
</script>

<div class="output">
	{#if files.length > 1}
		<div class="files" role="group" aria-label="Files of the output">
			{#each files as f, i (i)}
				<button type="button" class={{ on: file === i }} onclick={() => (file = i)}>
					{labelOf(f, i)}
				</button>
			{/each}
		</div>
	{/if}
	{#if loading && !result}
		<div class="empty"><ion-spinner name="crescent"></ion-spinner></div>
	{:else if error}
		<div class="empty">{error}</div>
	{:else if result}
		<ResultViewer {result} name="{node}_{port}" />
	{/if}
</div>

<style>
	.output {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.files {
		display: flex;
		gap: 6px;
	}
	.files button {
		font: inherit;
		font-size: 0.8rem;
		padding: 4px 12px;
		border-radius: 999px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text-2);
		cursor: pointer;
	}
	.files button.on {
		border-color: var(--ion-color-primary);
		color: var(--ion-color-primary);
		background: rgba(var(--ion-color-primary-rgb), 0.1);
		font-weight: 600;
	}
</style>
