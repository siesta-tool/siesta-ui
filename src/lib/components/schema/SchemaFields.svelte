<!--
	A form that edits a JSON object as its schema describes it. Nested objects become sections,
	lists of objects become lists of sections. Fields left empty are left out of the value, so the
	server's defaults apply; an emptied nested object is removed too.

	  <SchemaFields schema={GEN} root={GEN} bind:value={config} only={['num_traces', 'seed']} />
-->
<script lang="ts">
	import { addOutline, chevronDown, linkOutline, trashOutline } from 'ionicons/icons';
	import {
		labelOf,
		properties,
		type JsonSchema,
		type PropertyInfo
	} from '#lib/features/form/jsonschema.js';
	import type { FieldHints } from './hints';
	import SchemaFields from './SchemaFields.svelte';
	import ValueField from './ValueField.svelte';

	let {
		schema,
		root = schema,
		value = $bindable(),
		path = '',
		only,
		hide = [],
		hints = {},
		errors = {},
		bound = {},
		layout = 'grid'
	}: {
		schema: JsonSchema;
		/** The schema that local refs resolve against. */
		root?: JsonSchema;
		value: Record<string, unknown> | undefined;
		/** Path of this object in the root value, for hints, errors and bindings ("timestamps"). */
		path?: string;
		/** The fields shown, in this order; all when omitted. */
		only?: string[];
		hide?: string[];
		hints?: FieldHints;
		/** Messages by field path. */
		errors?: Record<string, string>;
		/** Fields whose value comes from elsewhere (a pipeline binding), with the explanation. */
		bound?: Record<string, string>;
		/** 'grid': as many columns as fit; 'stack': one column, for side panels. */
		layout?: 'grid' | 'stack';
	} = $props();

	const all = $derived(properties(schema, root));
	/** The hint of a field; `list.*.field` applies to every item of a list. */
	const hintFor = (p: string) => hints[p] ?? hints[p.replace(/\.\d+(?=\.|$)/g, '.*')];
	const current = $derived(value ?? {});
	const fullPath = (name: string) => (path ? `${path}.${name}` : name);
	const shown = $derived.by(() => {
		const visible = all.filter(
			(p) =>
				!hide.includes(p.name) &&
				!hide.includes(fullPath(p.name)) &&
				(hintFor(fullPath(p.name))?.showIf?.(current) ?? true)
		);
		return only ? only.flatMap((n) => visible.filter((p) => p.name === n)) : visible;
	});

	function set(name: string, v: unknown) {
		const next = { ...current };
		const empty =
			v === undefined ||
			(v !== null && typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);
		if (empty) delete next[name];
		else next[name] = v;
		value = next;
	}

	const items = (name: string): Record<string, unknown>[] =>
		Array.isArray(current[name]) ? (current[name] as Record<string, unknown>[]) : [];

	function setItem(name: string, i: number, v: Record<string, unknown> | undefined) {
		const list = [...items(name)];
		list[i] = v ?? {};
		set(name, list);
	}

	function addItem(info: PropertyInfo) {
		set(info.name, [...items(info.name), {}]);
	}

	function removeItem(name: string, i: number) {
		const list = items(name).filter((_, j) => j !== i);
		set(name, list.length ? list : undefined);
	}

	/** A short summary of an item of a list, for its header. */
	function summary(item: Record<string, unknown>): string {
		const parts = Object.values(item)
			.filter((v) => v !== null && typeof v !== 'object')
			.slice(0, 3)
			.map(String);
		return parts.join(' · ');
	}

	const hasError = (prefix: string) =>
		Object.keys(errors).some((k) => k === prefix || k.startsWith(`${prefix}.`));
</script>

<div class={['fields', layout]}>
	{#each shown as info (info.name)}
		{const p = $derived(fullPath(info.name))}
		{#if bound[p]}
			<div class="bound">
				<span class="label">{hintFor(p)?.label ?? info.label}</span>
				<span class="bound-note">
					<ion-icon icon={linkOutline} aria-hidden="true"></ion-icon>{bound[p]}
				</span>
			</div>
		{:else if info.kind === 'object'}
			<details
				class="section"
				open={hasError(p) || current[info.name] !== undefined || info.required || undefined}
			>
				<summary>
					<ion-icon icon={chevronDown} aria-hidden="true"></ion-icon>
					{hintFor(p)?.label ?? info.label}
					{#if current[info.name] !== undefined}<span class="dot" title="Set"></span>{/if}
				</summary>
				{#if hintFor(p)?.help ?? info.description}
					<p class="section-help">{hintFor(p)?.help ?? info.description}</p>
				{/if}
				<SchemaFields
					schema={info.schema}
					{root}
					bind:value={
						() => current[info.name] as Record<string, unknown> | undefined,
						(v) => set(info.name, v)
					}
					path={p}
					{hints}
					{errors}
					{bound}
					{layout}
				/>
			</details>
		{:else if info.kind === 'object-list'}
			<div class="list">
				<div class="list-head">
					<span class="label">{hintFor(p)?.label ?? info.label}</span>
					<button type="button" class="add" onclick={() => addItem(info)}>
						<ion-icon icon={addOutline} aria-hidden="true"></ion-icon>Add
					</button>
				</div>
				{#if hintFor(p)?.help ?? info.description}
					<p class="section-help">{hintFor(p)?.help ?? info.description}</p>
				{/if}
				{#each items(info.name) as item, i (i)}
					<div class="item">
						<div class="item-head">
							<span class="faint">{labelOf(info.schema.items?.title ?? 'Item')} {i + 1}</span>
							<span class="item-sum">{summary(item)}</span>
							<button
								type="button"
								class="remove"
								aria-label="Remove"
								onclick={() => removeItem(info.name, i)}
							>
								<ion-icon icon={trashOutline}></ion-icon>
							</button>
						</div>
						<SchemaFields
							schema={info.schema.items ?? {}}
							{root}
							bind:value={() => item, (v) => setItem(info.name, i, v)}
							path={`${p}.${i}`}
							{hints}
							{errors}
							{layout}
						/>
					</div>
				{/each}
			</div>
		{:else}
			<ValueField
				{info}
				value={current[info.name]}
				onchange={(v) => set(info.name, v)}
				hint={hintFor(p)}
				error={errors[p]}
			/>
		{/if}
	{/each}
</div>

<style>
	.fields {
		display: grid;
		gap: 12px 16px;
		align-items: start;
	}
	.fields.grid {
		grid-template-columns: repeat(auto-fill, minmax(min(210px, 100%), 1fr));
	}
	.fields.stack {
		grid-template-columns: 1fr;
	}
	.section,
	.list {
		grid-column: 1 / -1;
	}
	.section {
		border: 1px solid var(--s-border);
		border-radius: 10px;
		padding: 8px 12px 12px;
		background: var(--s-surface-2);
	}
	.section summary {
		cursor: pointer;
		list-style: none;
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 0.82rem;
		font-weight: 650;
		color: var(--s-text-2);
		padding: 2px 0 8px;
	}
	.section summary::-webkit-details-marker {
		display: none;
	}
	.section:not([open]) summary {
		padding-bottom: 0;
	}
	.section summary ion-icon {
		transition: transform 0.15s;
	}
	.section:not([open]) summary ion-icon {
		transform: rotate(-90deg);
	}
	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--ion-color-primary);
	}
	.section-help {
		margin: -4px 0 10px;
		font-size: 0.74rem;
		color: var(--s-text-3);
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.list-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.list .section-help {
		margin: -4px 0 0;
	}
	.label {
		font-size: 0.76rem;
		color: var(--s-text-2);
		font-weight: 600;
	}
	.item {
		border: 1px solid var(--s-border);
		border-radius: 10px;
		padding: 8px 12px 12px;
		background: var(--s-surface-2);
	}
	.item-head {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 8px;
		font-size: 0.78rem;
	}
	.item-sum {
		flex: 1;
		color: var(--s-text-2);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--s-font-mono);
		font-size: 0.74rem;
	}
	.add,
	.remove {
		font: inherit;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text-2);
		border-radius: 8px;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 0.78rem;
		padding: 3px 9px;
	}
	.remove {
		padding: 3px 6px;
	}
	.add:hover {
		border-color: var(--ion-color-primary);
		color: var(--ion-color-primary);
	}
	.remove:hover {
		border-color: var(--ion-color-danger);
		color: var(--ion-color-danger);
	}
	.bound {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.bound-note {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 0.8rem;
		padding: 7px 10px;
		border-radius: 8px;
		border: 1px dashed rgba(var(--ion-color-secondary-rgb), 0.6);
		background: rgba(var(--ion-color-secondary-rgb), 0.07);
		color: var(--s-text);
	}
	.bound-note ion-icon {
		color: var(--ion-color-secondary);
		flex: none;
	}
</style>
