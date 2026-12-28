<!-- The steps a pipeline is built from: drag one onto the canvas, or click it to add it. -->
<script lang="ts">
	import { searchOutline } from 'ionicons/icons';
	import type { Catalog, TriggerType } from './model';
	import { CATEGORIES, CATEGORY_ORDER, TRIGGERS, operatorIcon } from './notation';

	let {
		catalog,
		onadd,
		ontrigger
	}: {
		catalog: Catalog;
		onadd: (operator: string) => void;
		ontrigger: (type: TriggerType) => void;
	} = $props();

	const DRAG_TYPE = 'application/x-siesta-pipeline';
	let query = $state('');

	const groups = $derived.by(() => {
		const q = query.trim().toLowerCase();
		return CATEGORY_ORDER.map((cat) => ({
			cat,
			ops: catalog.operators.filter(
				(o) =>
					o.category === cat &&
					(!q ||
						o.title.toLowerCase().includes(q) ||
						o.id.includes(q) ||
						o.description.toLowerCase().includes(q))
			)
		})).filter((g) => g.ops.length);
	});
	const triggers = $derived(
		(Object.entries(TRIGGERS) as [TriggerType, (typeof TRIGGERS)[TriggerType]][]).filter(
			([, t]) => !query.trim() || t.label.toLowerCase().includes(query.trim().toLowerCase())
		)
	);

	function dragStart(e: DragEvent, data: string) {
		e.dataTransfer?.setData(DRAG_TYPE, data);
		if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
	}

	/** The first sentence of a description, for the tooltip's first line. */
	const first = (text: string) => text.split(/(?<=\.)\s/)[0] ?? text;
</script>

<div class="palette">
	<label class="search">
		<ion-icon icon={searchOutline} aria-hidden="true"></ion-icon>
		<input type="search" placeholder="Find a step" bind:value={query} aria-label="Find a step" />
	</label>
	<div class="scroll">
		{#if triggers.length}
			<div class="group">
				<div class="group-head c-trigger">Triggers</div>
				{#each triggers as [type, t] (type)}
					<button
						type="button"
						class="item c-trigger"
						draggable="true"
						ondragstart={(e) => dragStart(e, `trigger:${type}`)}
						onclick={() => ontrigger(type)}
						title={t.about}
					>
						<span class="glyph event"><ion-icon icon={t.icon} aria-hidden="true"></ion-icon></span>
						<span class="text"><b>{t.label}</b><span>{t.about}</span></span>
					</button>
				{/each}
			</div>
		{/if}
		{#each groups as g (g.cat)}
			<div class="group">
				<div class={['group-head', `c-${g.cat}`]} title={CATEGORIES[g.cat].about}>
					{CATEGORIES[g.cat].label}
				</div>
				{#each g.ops as o (o.id)}
					<button
						type="button"
						class={['item', `c-${o.category}`]}
						draggable="true"
						ondragstart={(e) => dragStart(e, `op:${o.id}`)}
						onclick={() => onadd(o.id)}
						title="{o.title}: {first(o.description)}"
					>
						<span class={['glyph', `g-${o.category}`]}>
							<ion-icon icon={operatorIcon(o.id, o.category)} aria-hidden="true"></ion-icon>
						</span>
						<span class="text">
							<b>{o.title}</b>
							<span>
								{o.inputs.map((p) => p.name).join(', ') || '–'} → {o.outputs
									.map((p) => p.name)
									.join(', ') || '–'}
							</span>
						</span>
					</button>
				{/each}
			</div>
		{/each}
		{#if !groups.length && !triggers.length}
			<p class="faint none">No step matches “{query}”.</p>
		{/if}
	</div>
	<p class="tip faint">Drag onto the canvas, or click to add.</p>
</div>

<style>
	.palette {
		--c-source: #0f8f80;
		--c-query: #257de0;
		--c-mining: #4b4fb0;
		--c-analyser: #8a4fd0;
		--c-condition: #b87400;
		--c-sink: #3a4058;
		--c-trigger: #0a8a1f;
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}
	:global(.ion-palette-dark) .palette {
		--c-source: #2cc2ad;
		--c-query: #4f9cf0;
		--c-mining: #8b8ff0;
		--c-analyser: #b384f0;
		--c-condition: #f0b030;
		--c-sink: #c4c8d6;
		--c-trigger: #4cc95a;
	}
	.search {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 10px 10px 6px;
		padding: 0 10px;
		border: 1px solid var(--s-border);
		border-radius: 8px;
		background: var(--s-surface-2);
		color: var(--s-text-3);
	}
	.search input {
		flex: 1;
		border: none;
		background: none;
		font: inherit;
		font-size: 0.84rem;
		padding: 7px 0;
		color: var(--s-text);
		outline: none;
		min-width: 0;
	}
	.scroll {
		flex: 1;
		overflow-y: auto;
		padding: 0 8px 8px;
	}
	.group-head {
		font-size: 0.66rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.07em;
		color: var(--s-text-3);
		padding: 12px 6px 4px;
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.group-head::before {
		content: '';
		width: 8px;
		height: 8px;
		border-radius: 2px;
		background: var(--c);
	}
	.c-source {
		--c: var(--c-source);
	}
	.c-query {
		--c: var(--c-query);
	}
	.c-mining {
		--c: var(--c-mining);
	}
	.c-analyser {
		--c: var(--c-analyser);
	}
	.c-condition {
		--c: var(--c-condition);
	}
	.c-sink {
		--c: var(--c-sink);
	}
	.c-trigger {
		--c: var(--c-trigger);
	}
	.item {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		text-align: left;
		border: 1px solid transparent;
		background: none;
		font: inherit;
		color: var(--s-text);
		padding: 6px 6px;
		border-radius: 9px;
		cursor: grab;
	}
	.item:hover {
		background: var(--s-surface-2);
		border-color: var(--s-border);
	}
	.item:active {
		cursor: grabbing;
	}
	.glyph {
		flex: none;
		width: 30px;
		height: 26px;
		display: grid;
		place-items: center;
		border-radius: 7px;
		border: 1.5px solid var(--c);
		color: var(--c);
		font-size: 15px;
		background: var(--s-surface);
	}
	.glyph.event {
		width: 26px;
		border-radius: 50%;
		margin: 0 2px;
	}
	.glyph.g-condition {
		width: 22px;
		height: 22px;
		margin: 0 4px;
		border-radius: 3px;
		transform: rotate(45deg);
	}
	.glyph.g-condition ion-icon {
		transform: rotate(-45deg);
		font-size: 13px;
	}
	.glyph.g-sink {
		width: 26px;
		border-radius: 50%;
		border-width: 3px;
		margin: 0 2px;
	}
	.glyph.g-source {
		border-radius: 8px / 5px;
	}
	.text {
		display: flex;
		flex-direction: column;
		min-width: 0;
		line-height: 1.25;
	}
	.text b {
		font-size: 0.84rem;
		font-weight: 600;
	}
	.text span {
		font-size: 0.7rem;
		color: var(--s-text-3);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--s-font-mono);
	}
	.c-trigger .text span {
		font-family: inherit;
	}
	.none {
		padding: 12px 6px;
		font-size: 0.84rem;
	}
	.tip {
		margin: 0;
		padding: 8px 12px;
		font-size: 0.72rem;
		border-top: 1px solid var(--s-border);
	}
</style>
