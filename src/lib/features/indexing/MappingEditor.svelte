<script lang="ts">
	import { toText } from '#lib/util/text.js';
	import { MAPPING_KEYS, type Mapping, type MappingKey } from './sniff';

	let {
		mapping = $bindable(),
		columns
	}: {
		mapping: Mapping;
		/** The fields found in the file; free text when there are none. */
		columns: string[];
	} = $props();

	const ABOUT: Record<MappingKey, { label: string; help: string }> = {
		trace_id: {
			label: 'Trace id',
			help: 'Which trace (case) an event belongs to. Several columns are joined into one id.'
		},
		activity: { label: 'Activity', help: 'What happened.' },
		start_timestamp: { label: 'Timestamp', help: 'When it happened; events are ordered by it.' },
		position: {
			label: 'Position',
			help: 'Optional: the order of events within a trace, if not by time.'
		},
		attributes: {
			label: 'Attributes',
			help: 'Other fields to keep, for attribute conditions and analyses.'
		}
	};

	const value = (e: Event) => (e as CustomEvent<{ value: unknown }>).detail.value;

	function fromSelect(key: MappingKey, v: unknown) {
		let cols = Array.isArray(v) ? v.map((x) => toText(x)) : [];
		if (key === 'attributes' && cols.includes('*') && cols.length > 1) {
			// "All other fields" excludes picking some.
			cols = mapping.attributes.includes('*') ? cols.filter((c) => c !== '*') : ['*'];
		}
		mapping[key] = cols;
	}

	function fromText(key: MappingKey, text: string) {
		mapping[key] = text
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean);
	}
</script>

<div class="mapping">
	{#each MAPPING_KEYS as key (key)}
		<div class={['row', { required: key !== 'position' && key !== 'attributes' }]}>
			<div class="what">
				<b>{ABOUT[key].label}</b>
				<span class="faint">{ABOUT[key].help}</span>
			</div>
			{#if columns.length}
				<ion-select
					aria-label={ABOUT[key].label}
					fill="outline"
					interface="popover"
					multiple
					placeholder={key === 'position' || key === 'attributes' ? 'None' : 'Choose a column'}
					value={mapping[key]}
					onionChange={(e: Event) => fromSelect(key, value(e))}
				>
					{#if key === 'attributes'}
						<ion-select-option value="*">All other fields</ion-select-option>
					{/if}
					{#each columns as c (c)}
						<ion-select-option value={c}>{c}</ion-select-option>
					{/each}
				</ion-select>
			{:else}
				<ion-input
					aria-label={ABOUT[key].label}
					fill="outline"
					placeholder={key === 'attributes'
						? '* for all other fields'
						: 'Field name; several separated by commas'}
					value={mapping[key].join(', ')}
					onionChange={(e: Event) => fromText(key, toText(value(e), ''))}
				></ion-input>
			{/if}
		</div>
	{/each}
</div>

<style>
	.mapping {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.row {
		display: grid;
		grid-template-columns: minmax(180px, 1fr) minmax(200px, 1.3fr);
		gap: 16px;
		align-items: center;
	}
	.what {
		display: flex;
		flex-direction: column;
		font-size: 0.85rem;
		gap: 1px;
	}
	.what span {
		font-size: 0.76rem;
	}
	.required .what b::after {
		content: ' *';
		color: var(--ion-color-danger);
	}
	ion-select,
	ion-input {
		--border-radius: 8px;
		min-height: 44px;
	}
	@media (max-width: 700px) {
		.row {
			grid-template-columns: 1fr;
			gap: 4px;
		}
	}
</style>
