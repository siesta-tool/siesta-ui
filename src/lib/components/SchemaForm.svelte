<script lang="ts">
	import { invalidWhen } from '#lib/util/invalid.js';
	import { chevronDown } from 'ionicons/icons';
	import type { FieldSpec } from '#lib/api/forms.js';
	import { CONTEXT_FIELDS, NEVER_SHOWN, type FieldHints } from '#lib/features/form/hints.js';
	import { fieldLabel, type RawValues } from '#lib/features/form/values.js';
	import { toText } from '#lib/util/text.js';

	let {
		specs,
		values = $bindable(),
		errors = {},
		primary,
		hide = [],
		hints = {},
		moreLabel = 'More options'
	}: {
		specs: FieldSpec[];
		values: RawValues;
		/** Messages by field name (parse errors, a 422's field errors). */
		errors?: Record<string, string>;
		/** Fields shown up front, in this order; the rest go under "More options". All when omitted. */
		primary?: string[];
		hide?: string[];
		hints?: FieldHints;
		moreLabel?: string;
	} = $props();

	const hidden = $derived(new Set([...CONTEXT_FIELDS, ...NEVER_SHOWN, ...hide]));
	const visible = $derived(
		specs.filter((s) => !hidden.has(s.name) && (hints[s.name]?.showIf?.(values) ?? true))
	);
	const front = $derived(
		primary ? primary.flatMap((n) => visible.filter((s) => s.name === n)) : visible
	);
	const rest = $derived(primary ? visible.filter((s) => !primary.includes(s.name)) : []);
	const restHasError = $derived(rest.some((s) => errors[s.name]));

	const WIDE = new Set(['json', 'list-of-lists']);

	function help(spec: FieldSpec): string {
		const text = hints[spec.name]?.help ?? spec.description ?? '';
		return text.replace(/\*\*/g, '').trim();
	}

	function placeholder(spec: FieldSpec): string {
		const hint = hints[spec.name]?.placeholder;
		if (hint) return hint;
		if (spec.default === undefined || spec.default === null) return spec.nullable ? 'not set' : '';
		const d = Array.isArray(spec.default) ? spec.default.join(', ') : toText(spec.default);
		return `default: ${d}`;
	}

	function options(spec: FieldSpec) {
		return (
			hints[spec.name]?.options ??
			(spec.options ?? []).map((o) => ({ value: toText(o), label: toText(o) }))
		);
	}

	const labelOf = (spec: FieldSpec) => hints[spec.name]?.label ?? fieldLabel(spec);
	const isOn = (spec: FieldSpec, value: string) =>
		Array.isArray(values[spec.name]) && (values[spec.name] as string[]).includes(value);

	const detailValue = (e: Event) => (e as CustomEvent<{ value?: unknown }>).detail.value;

	function toggleChoice(spec: FieldSpec, value: string) {
		const current = Array.isArray(values[spec.name]) ? (values[spec.name] as string[]) : [];
		let next: string[];
		if (current.includes(value)) next = current.filter((v) => v !== value);
		else if (value === '*') next = ['*'];
		else next = [...current.filter((v) => v !== '*'), value];
		values[spec.name] = next;
	}
</script>

{#snippet field(spec: FieldSpec)}
	<div
		class={['field', `kind-${spec.kind}`, { wide: hints[spec.name]?.wide ?? WIDE.has(spec.kind) }]}
	>
		{#if spec.kind === 'boolean'}
			<ion-toggle
				checked={values[spec.name] === true}
				label-placement="end"
				justify="start"
				onionChange={(e: Event) =>
					(values[spec.name] = (e as CustomEvent<{ checked: boolean }>).detail.checked)}
			>
				{labelOf(spec)}
			</ion-toggle>
		{:else if spec.kind === 'enum-list'}
			<span class="label">{labelOf(spec)}</span>
			<div class="choices" role="group" aria-label={labelOf(spec)}>
				{#each options(spec) as o (o.value)}
					<button
						type="button"
						class={['choice', { on: isOn(spec, o.value) }]}
						aria-pressed={isOn(spec, o.value)}
						onclick={() => toggleChoice(spec, o.value)}
					>
						{o.value === '*' ? 'All' : o.label}
					</button>
				{/each}
			</div>
		{:else if options(spec).length}
			<ion-select
				label={labelOf(spec)}
				label-placement="stacked"
				fill="outline"
				interface="popover"
				placeholder={placeholder(spec)}
				value={values[spec.name]}
				{@attach invalidWhen(!!errors[spec.name])}
				onionChange={(e: Event) => (values[spec.name] = toText(detailValue(e), ''))}
			>
				{#if spec.nullable && spec.default === undefined}
					<ion-select-option value="">Not set</ion-select-option>
				{/if}
				{#each options(spec) as o (o.value)}
					<ion-select-option value={o.value}>{o.label}</ion-select-option>
				{/each}
			</ion-select>
		{:else if spec.kind === 'json'}
			<ion-textarea
				label={labelOf(spec)}
				label-placement="stacked"
				fill="outline"
				class="mono"
				{@attach invalidWhen(!!errors[spec.name])}
				auto-grow
				rows={3}
				placeholder={placeholder(spec) || '{ }'}
				value={toText(values[spec.name], '')}
				error-text={errors[spec.name]}
				onionInput={(e: Event) => (values[spec.name] = toText(detailValue(e), ''))}
			></ion-textarea>
		{:else}
			<ion-input
				label={labelOf(spec)}
				label-placement="stacked"
				fill="outline"
				type={spec.kind === 'number' || spec.kind === 'integer' ? 'number' : 'text'}
				step={spec.kind === 'integer' ? '1' : 'any'}
				min={spec.min}
				max={spec.max}
				placeholder={placeholder(spec)}
				value={toText(values[spec.name], '')}
				{@attach invalidWhen(!!errors[spec.name])}
				error-text={errors[spec.name]}
				onionInput={(e: Event) => (values[spec.name] = toText(detailValue(e), ''))}
			></ion-input>
		{/if}
		{#if errors[spec.name] && (spec.kind === 'boolean' || spec.kind === 'enum-list' || options(spec).length)}
			<p class="error">{errors[spec.name]}</p>
		{/if}
		{#if help(spec)}<p class="help" title={help(spec)}>{help(spec)}</p>{/if}
	</div>
{/snippet}

<div class="fields">
	{#each front as spec (spec.name)}{@render field(spec)}{/each}
</div>

{#if rest.length}
	<details class="more" open={restHasError || undefined}>
		<summary><ion-icon icon={chevronDown} aria-hidden="true"></ion-icon>{moreLabel}</summary>
		<div class="fields">
			{#each rest as spec (spec.name)}{@render field(spec)}{/each}
		</div>
	</details>
{/if}

<style>
	.fields {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(230px, 100%), 1fr));
		gap: 14px 18px;
		align-items: start;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.field.wide {
		grid-column: 1 / -1;
	}
	.field.kind-boolean {
		padding-top: 6px;
	}
	.label {
		font-size: 0.78rem;
		color: var(--s-text-2);
		font-weight: 550;
	}
	.help {
		margin: 0;
		font-size: 0.76rem;
		line-height: 1.35;
		color: var(--s-text-3);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.error {
		margin: 0;
		font-size: 0.78rem;
		color: var(--ion-color-danger);
	}
	.choices {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.choice {
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text-2);
		border-radius: 999px;
		padding: 5px 12px;
		font: inherit;
		font-size: 0.82rem;
		cursor: pointer;
		text-transform: capitalize;
	}
	.choice:hover {
		border-color: var(--ion-color-primary);
	}
	.choice.on {
		background: rgba(var(--ion-color-primary-rgb), 0.12);
		border-color: var(--ion-color-primary);
		color: var(--ion-color-primary);
		font-weight: 600;
	}
	.mono {
		--highlight-color-focused: var(--ion-color-primary);
		font-family: var(--s-font-mono);
		font-size: 0.85rem;
	}
	.more {
		margin-top: 16px;
		border-top: 1px dashed var(--s-border);
		padding-top: 12px;
	}
	.more summary {
		cursor: pointer;
		list-style: none;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 0.85rem;
		font-weight: 600;
		color: var(--s-text-2);
		margin-bottom: 12px;
	}
	.more summary::-webkit-details-marker {
		display: none;
	}
	.more summary ion-icon {
		transition: transform 0.15s;
	}
	.more:not([open]) summary ion-icon {
		transform: rotate(-90deg);
	}
	ion-input,
	ion-select,
	ion-textarea {
		--border-radius: 8px;
		min-height: 52px;
	}
</style>
