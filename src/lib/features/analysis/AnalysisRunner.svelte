<script lang="ts">
	import { onDestroy } from 'svelte';
	import { page } from '$app/state';
	import { playOutline } from 'ionicons/icons';
	import { REQUEST_FIELDS } from '#lib/api/forms.js';
	import ResultViewer from '#lib/components/ResultViewer.svelte';
	import RunStatus from '#lib/components/RunStatus.svelte';
	import SchemaForm from '#lib/components/SchemaForm.svelte';
	import { buildBody, rawValues, type RawValues } from '#lib/features/form/values.js';
	import { loadPrefill } from '#lib/features/prefill.js';
	import { fieldErrorsOf, TaskRun } from '#lib/features/run.svelte.js';
	import { logContext } from '#lib/stores/logContext.svelte.js';
	import { toText } from '#lib/util/text.js';
	import type { AnalysisMethod } from './methods';

	let { method }: { method: AnalysisMethod } = $props();

	// The method does not change for the life of this component (the page keys it).
	// svelte-ignore state_referenced_locally
	const m = method;
	const base = REQUEST_FIELDS[m.operation] ?? [];
	const extra = m.methodParams ?? [];
	const specs = [...base, ...extra];

	const run = new TaskRun(m.operation);
	onDestroy(() => run.dispose());

	function initial(from: Record<string, unknown> = {}): RawValues {
		const mp = (from.method_params ?? {}) as Record<string, unknown>;
		return {
			...rawValues(base, from),
			...rawValues(extra, mp),
			...(Object.keys(from).length ? {} : m.initial)
		};
	}

	let values = $state(initial());
	let parseErrors = $state<Record<string, string>>({});
	const errors = $derived({ ...fieldErrorsOf(run.error), ...parseErrors });

	$effect(() => {
		void loadPrefill(page.url.searchParams.get('from')).then((p) => {
			if (!p?.endpoint.endsWith(`/analyser/${m.operation.replace('analyser_', '')}`)) return;
			values = initial(p.params);
			if (typeof p.params.log_name === 'string' && p.params.log_name !== logContext.log) {
				logContext.select(
					toText(p.params.storage_namespace, logContext.namespace),
					p.params.log_name
				);
			}
		});
	});

	async function submit() {
		const main = buildBody(base, values, {
			log_name: logContext.log,
			storage_namespace: logContext.namespace
		});
		const params = buildBody(extra, values);
		const errs = { ...(main.ok ? {} : main.errors), ...(params.ok ? {} : params.errors) };
		if (!main.ok || !params.ok) {
			parseErrors = errs;
			return;
		}
		parseErrors = {};
		const body = { ...main.body };
		if (extra.length && Object.keys(params.body).length) body.method_params = params.body;
		// The body's type depends on the operation; the generated specs match it.
		await run.start({ body } as never);
	}

	const resultName = $derived(`${logContext.log}_${m.id}`);
</script>

<div class="card form">
	<SchemaForm {specs} bind:values {errors} primary={m.primary} hints={m.hints} hide={m.hide} />
	<div class="actions">
		<ion-button onclick={() => void submit()} disabled={run.busy}>
			<ion-icon slot="start" icon={playOutline}></ion-icon>Run
		</ion-button>
	</div>
	<RunStatus {run} label={m.title} />
</div>

{#if run.result}
	<div class="card">
		<div class="card-head"><h2>Result</h2></div>
		<ResultViewer result={run.result} name={resultName} />
	</div>
{/if}

<style>
	.form {
		display: flex;
		flex-direction: column;
		gap: 14px;
		margin-bottom: 16px;
	}
</style>
