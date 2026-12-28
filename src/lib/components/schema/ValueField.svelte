<script lang="ts">
	import { toText } from '#lib/util/text.js';
	import { addOutline, closeOutline } from 'ionicons/icons';
	import { formatLoose, parseLoose, type PropertyInfo } from '#lib/features/form/jsonschema.js';
	import type { FieldHint } from './hints';

	let {
		info,
		value,
		onchange,
		hint = {},
		error
	}: {
		info: PropertyInfo;
		/** The current value; undefined when not set (the server's default applies). */
		value: unknown;
		onchange: (value: unknown) => void;
		hint?: FieldHint;
		error?: string;
	} = $props();

	const id = $props.id();
	const label = $derived(hint.label ?? info.label);
	const help = $derived(hint.help ?? info.description);
	const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

	/** Set a value; the default is sent as "not set", so the server's own default applies. */
	function set(v: unknown) {
		onchange(
			v === undefined || (info.default !== undefined && same(v, info.default)) ? undefined : v
		);
	}

	const splitList = (t: string) =>
		t
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean);

	function format(v: unknown): string {
		if (v === undefined || v === null) return '';
		switch (info.kind) {
			case 'string-list':
			case 'number-list':
				return Array.isArray(v) ? v.join(', ') : toText(v);
			case 'list-of-lists':
				return Array.isArray(v)
					? v.map((g) => (Array.isArray(g) ? g.join(', ') : toText(g))).join('; ')
					: toText(v);
			case 'any':
				return formatLoose(v);
			default:
				return toText(v);
		}
	}

	/** Parse the text of a field: the value, or an error. */
	function parse(t: string): { ok: true; value: unknown } | { ok: false; error: string } {
		const text = t.trim();
		if (text === '') return { ok: true, value: undefined };
		switch (info.kind) {
			case 'number':
			case 'integer': {
				const n = Number(text);
				if (!Number.isFinite(n)) return { ok: false, error: 'Enter a number' };
				if (info.kind === 'integer' && !Number.isInteger(n))
					return { ok: false, error: 'Enter a whole number' };
				if (info.min !== undefined && n < info.min)
					return { ok: false, error: `At least ${info.min}` };
				if (info.max !== undefined && n > info.max)
					return { ok: false, error: `At most ${info.max}` };
				return { ok: true, value: n };
			}
			case 'string-list':
				return { ok: true, value: splitList(text) };
			case 'number-list': {
				const items = splitList(text).map(Number);
				if (items.some((n) => !Number.isFinite(n)))
					return { ok: false, error: 'Numbers, separated by commas' };
				return { ok: true, value: items };
			}
			case 'list-of-lists':
				return {
					ok: true,
					value: text
						.split(';')
						.map(splitList)
						.filter((g) => g.length)
				};
			case 'any':
				return { ok: true, value: parseLoose(t) };
			default:
				return { ok: true, value: t };
		}
	}

	// The text the user types; reset when the value changes from outside.
	let text = $state('');
	let localError = $state<string | null>(null);
	/** A value as it takes effect: the default when not set. */
	const effective = (v: unknown) => (v === undefined || v === null ? info.default : v);
	$effect.pre(() => {
		const v = value;
		const p = parse(text);
		if (!p.ok || !same(effective(p.value), effective(v))) {
			text = format(v);
			localError = null;
		}
	});

	function input(t: string) {
		text = t;
		const p = parse(t);
		if (!p.ok) {
			localError = p.error;
			return;
		}
		localError = null;
		set(p.value);
	}

	const placeholder = $derived.by(() => {
		if (hint.placeholder) return hint.placeholder;
		const d = info.default;
		if (d === undefined || d === null) return info.nullable ? 'not set' : '';
		if (Array.isArray(d)) return d.length ? `default: ${format(d)}` : '';
		return `default: ${format(d)}`;
	});

	const options = $derived(
		hint.options ?? info.options.map((o) => ({ value: String(o), label: String(o) }))
	);
	const current = $derived(value ?? info.default);
	const listValue = $derived(Array.isArray(current) ? current.map(String) : []);

	function toggleChoice(v: string) {
		let next: string[];
		if (listValue.includes(v)) next = listValue.filter((x) => x !== v);
		else if (v === '*') next = ['*'];
		else next = [...listValue.filter((x) => x !== '*'), v];
		set(next);
	}

	// string-map: rows of [key, value]
	const entries = $derived(
		value && typeof value === 'object' && !Array.isArray(value)
			? Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, String(v)] as const)
			: []
	);
	function setEntries(rows: (readonly [string, string])[]) {
		const obj = Object.fromEntries(rows);
		set(Object.keys(obj).length ? obj : undefined);
	}

	const shownError = $derived(error ?? localError ?? undefined);
	const listId = $derived(hint.suggestions?.length ? `${id}-list` : undefined);
</script>

<div class={['vf', `k-${info.kind}`, { wide: hint.wide, invalid: !!shownError }]}>
	{#if info.kind === 'boolean'}
		<label class="check" for={id}>
			<input
				{id}
				type="checkbox"
				checked={current === true}
				onchange={(e) => set(e.currentTarget.checked)}
			/>
			<span>
				{label}{#if info.required}<span class="req">*</span>{/if}
			</span>
		</label>
	{:else}
		<label class="label" for={id}>
			{label}{#if info.required}<span class="req" title="Required">*</span>{/if}
		</label>
		{#if info.kind === 'enum'}
			<select
				{id}
				value={toText(current)}
				onchange={(e) => {
					const v = e.currentTarget.value;
					const opt = info.options.find((o) => String(o) === v);
					set(v === '' ? undefined : (opt ?? v));
				}}
			>
				{#if info.default === undefined || info.default === null}
					<option value="">{info.nullable ? 'Not set' : 'Choose…'}</option>
				{/if}
				{#each options as o (o.value)}
					<option value={o.value}>
						{o.label}{String(info.default) === o.value ? ' (default)' : ''}
					</option>
				{/each}
			</select>
		{:else if info.kind === 'enum-list'}
			<div class="choices" role="group" aria-label={label}>
				{#each options as o (o.value)}
					<button
						type="button"
						class={['choice', { on: listValue.includes(o.value) }]}
						aria-pressed={listValue.includes(o.value)}
						onclick={() => toggleChoice(o.value)}
					>
						{o.value === '*' ? 'All' : o.label}
					</button>
				{/each}
			</div>
		{:else if info.kind === 'string-map'}
			<div class="map">
				{#each entries as [k, v], i (i)}
					<div class="map-row">
						<input
							aria-label="Name"
							placeholder="name"
							value={k}
							onchange={(e) =>
								setEntries(
									entries.map((r, j) => (j === i ? ([e.currentTarget.value, r[1]] as const) : r))
								)}
						/>
						<input
							aria-label="Value"
							placeholder="value"
							value={v}
							onchange={(e) =>
								setEntries(
									entries.map((r, j) => (j === i ? ([r[0], e.currentTarget.value] as const) : r))
								)}
						/>
						<button
							type="button"
							class="icon-btn"
							aria-label="Remove"
							onclick={() => setEntries(entries.filter((_, j) => j !== i))}
						>
							<ion-icon icon={closeOutline}></ion-icon>
						</button>
					</div>
				{/each}
				<button
					type="button"
					class="add"
					onclick={() => setEntries([...entries, [`key_${entries.length + 1}`, ''] as const])}
				>
					<ion-icon icon={addOutline}></ion-icon>Add
				</button>
			</div>
		{:else if hint.rows || info.kind === 'list-of-lists'}
			<textarea
				{id}
				class={{ mono: hint.mono }}
				rows={hint.rows ?? 2}
				{placeholder}
				value={text}
				oninput={(e) => input(e.currentTarget.value)}></textarea>
		{:else}
			<input
				{id}
				class={{ mono: hint.mono || info.kind === 'any' }}
				type="text"
				inputmode={info.kind === 'number'
					? 'decimal'
					: info.kind === 'integer'
						? 'numeric'
						: undefined}
				list={listId}
				{placeholder}
				value={text}
				autocomplete="off"
				oninput={(e) => input(e.currentTarget.value)}
			/>
			{#if listId}
				<datalist id={listId}>
					{#each hint.suggestions ?? [] as s (s)}<option value={s}></option>{/each}
				</datalist>
			{/if}
		{/if}
	{/if}
	{#if shownError}
		<p class="error">{shownError}</p>
	{:else if help}
		<p class="help" title={help}>{help}</p>
	{/if}
</div>

<style>
	.vf {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.vf.wide,
	.vf.k-list-of-lists,
	.vf.k-string-map,
	.vf.k-enum-list {
		grid-column: 1 / -1;
	}
	.label {
		font-size: 0.76rem;
		color: var(--s-text-2);
		font-weight: 600;
	}
	.req {
		color: var(--ion-color-danger);
		margin-left: 2px;
	}
	input:not([type='checkbox']),
	select,
	textarea {
		font: inherit;
		font-size: 0.86rem;
		padding: 7px 10px;
		border-radius: 8px;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text);
		width: 100%;
		min-width: 0;
		box-sizing: border-box;
	}
	textarea {
		resize: vertical;
	}
	input:focus,
	select:focus,
	textarea:focus {
		outline: 2px solid rgba(var(--ion-color-primary-rgb), 0.35);
		border-color: var(--ion-color-primary);
	}
	.invalid input:not([type='checkbox']),
	.invalid select,
	.invalid textarea {
		border-color: var(--ion-color-danger);
	}
	.mono {
		font-family: var(--s-font-mono);
		font-size: 0.8rem;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 0.86rem;
		cursor: pointer;
		padding-top: 4px;
	}
	.check input {
		width: 16px;
		height: 16px;
		accent-color: var(--ion-color-primary);
	}
	.help {
		margin: 0;
		font-size: 0.74rem;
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
		font-size: 0.76rem;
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
		padding: 4px 11px;
		font: inherit;
		font-size: 0.8rem;
		cursor: pointer;
	}
	.choice.on {
		background: rgba(var(--ion-color-primary-rgb), 0.12);
		border-color: var(--ion-color-primary);
		color: var(--ion-color-primary);
		font-weight: 600;
	}
	.map {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.map-row {
		display: grid;
		grid-template-columns: 1fr 1.4fr auto;
		gap: 6px;
	}
	.icon-btn,
	.add {
		font: inherit;
		border: 1px solid var(--s-border);
		background: var(--s-surface);
		color: var(--s-text-2);
		border-radius: 8px;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.icon-btn {
		padding: 0 8px;
	}
	.add {
		align-self: flex-start;
		font-size: 0.8rem;
		padding: 4px 10px;
	}
	.icon-btn:hover,
	.add:hover {
		border-color: var(--ion-color-primary);
		color: var(--ion-color-primary);
	}
</style>
