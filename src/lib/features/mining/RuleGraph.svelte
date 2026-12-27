<script lang="ts">
	import EChart from '#lib/components/EChart.svelte';
	import type { VizColors } from '#lib/components/viz-colors.js';
	import { PAIR_CATEGORIES, ruleGraph, type Row } from './rules';

	let { rows }: { rows: Row[] } = $props();

	const graph = $derived(ruleGraph(rows));
	const present = $derived(
		PAIR_CATEGORIES.filter((c) => graph.edges.some((e) => e.category === c))
	);

	const esc = (s: string) =>
		s.replace(
			/[&<>"]/g,
			(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c
		);

	interface TipParams {
		dataType?: string;
		data?: {
			name?: string;
			source?: string;
			target?: string;
			category?: string;
			templates?: string[];
			support?: number;
			count?: number;
			unary?: string[];
		};
	}

	function option(c: VizColors) {
		return {
			aria: { enabled: true },
			tooltip: {
				confine: true,
				backgroundColor: c.surface,
				borderColor: c.axis,
				textStyle: { color: c.ink, fontFamily: c.font, fontSize: 12 },
				formatter: (p: TipParams) => {
					const d = p.data ?? {};
					if (p.dataType === 'edge') {
						return `<b>${esc(d.source ?? '')}</b> ${d.category === 'unordered' ? '–' : '→'} <b>${esc(d.target ?? '')}</b><br>${esc(d.category ?? '')}: ${esc((d.templates ?? []).join(', '))}<br>support ${((d.support ?? 0) * 100).toFixed(1)}%`;
					}
					const unary = d.unary?.length ? `<br>${esc(d.unary.join(', '))}` : '';
					return `<b>${esc(d.name ?? '')}</b><br>${d.count ?? 0} constraints${unary}`;
				}
			},
			series: [
				{
					type: 'graph',
					// A circle reads best for a few activities; a force layout spreads out many.
					layout: graph.nodes.length <= 24 ? 'circular' : 'force',
					circular: { rotateLabel: false },
					force: { repulsion: 600, edgeLength: [120, 260], gravity: 0.05 },
					roam: true,
					draggable: true,
					autoCurveness: true,
					left: 80,
					right: 80,
					top: 40,
					bottom: 40,
					label: {
						show: true,
						position: 'bottom',
						distance: 6,
						color: c.ink,
						fontSize: 12,
						fontFamily: c.font
					},
					emphasis: { focus: 'adjacency', lineStyle: { width: 3 } },
					edgeSymbolSize: 8,
					data: graph.nodes.map((n) => ({
						name: n.name,
						count: n.count,
						unary: n.unary,
						symbolSize: Math.min(36, 12 + Math.sqrt(n.count) * 4),
						itemStyle: { color: c.surface, borderColor: c.ink2, borderWidth: 2 }
					})),
					links: graph.edges.map((e) => ({
						source: e.source,
						target: e.target,
						category: e.category,
						templates: e.templates,
						support: e.support,
						symbol: e.category === 'unordered' ? ['none', 'none'] : ['none', 'arrow'],
						lineStyle: {
							color: c.cat[PAIR_CATEGORIES.indexOf(e.category)],
							width: 2,
							opacity: 0.9
						}
					}))
				}
			]
		};
	}
</script>

{#if graph.edges.length}
	<div class="legend" aria-label="Edge colors">
		{#each present as cat (cat)}
			<span class="item">
				<span class="swatch cat-{PAIR_CATEGORIES.indexOf(cat) + 1}"></span>{cat}
			</span>
		{/each}
		<span class="faint">
			Arrows point from source to target. Drag to move, scroll to zoom.
			{#if graph.omitted}Showing the {graph.edges.length} strongest of {graph.edges.length +
					graph.omitted} pairs.{/if}
		</span>
	</div>
	<EChart
		{option}
		height={520}
		label="Graph of the mined constraints between activities, colored by category"
	/>
{:else}
	<div class="empty">No constraint relates two activities; see the table.</div>
{/if}

<style>
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 16px;
		align-items: center;
		font-size: 0.82rem;
		margin-bottom: 6px;
	}
	.item {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		text-transform: capitalize;
	}
	.swatch {
		width: 18px;
		height: 3px;
		border-radius: 2px;
	}
	.cat-1 {
		background: var(--viz-cat-1);
	}
	.cat-2 {
		background: var(--viz-cat-2);
	}
	.cat-3 {
		background: var(--viz-cat-3);
	}
</style>
