<script lang="ts">
	import type { ECharts, EChartsCoreOption } from 'echarts/core';
	import { onMount } from 'svelte';
	import { readColors, type VizColors } from './viz-colors.js';
	import { theme } from '#lib/stores/theme.svelte.js';

	let {
		option,
		height = 260,
		label
	}: {
		/** Builds the ECharts option from the theme's colors. */
		option: (c: VizColors) => EChartsCoreOption;
		height?: number;
		/** Accessible description of the chart. */
		label: string;
	} = $props();

	let el: HTMLDivElement;
	let chart = $state<ECharts | null>(null);

	onMount(() => {
		let disposed = false;
		const ro = new ResizeObserver(() => chart?.resize());
		void import('./echarts.js').then(({ echarts }) => {
			if (disposed) return;
			chart = echarts.init(el, null, { renderer: 'canvas' });
			ro.observe(el);
		});
		return () => {
			disposed = true;
			ro.disconnect();
			chart?.dispose();
			chart = null;
		};
	});

	$effect(() => {
		void theme.dark; // redraw with the other palette when the theme changes
		if (!chart) return;
		const c = readColors();
		chart.setOption(
			{
				textStyle: { fontFamily: c.font, color: c.ink2 },
				aria: { enabled: true, label: { description: label } },
				animationDuration: 400,
				...option(c)
			},
			true
		);
	});
</script>

<div class="chart" bind:this={el} style:height="{height}px" role="img" aria-label={label}></div>

<style>
	.chart {
		width: 100%;
	}
</style>
