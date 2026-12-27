/** The chart tokens of the current theme (--viz-* in app.css), for ECharts options. */
export interface VizColors {
	surface: string;
	ink: string;
	ink2: string;
	grid: string;
	axis: string;
	series1: string;
	series2: string;
	good: string;
	neutral: string;
	critical: string;
	/** Categorical slots 1-3, in this order. */
	cat: [string, string, string];
	font: string;
}

export function readColors(): VizColors {
	const css = getComputedStyle(document.documentElement);
	const v = (name: string) => css.getPropertyValue(name).trim();
	return {
		surface: v('--viz-surface'),
		ink: v('--viz-ink'),
		ink2: v('--viz-ink-2'),
		grid: v('--viz-grid'),
		axis: v('--viz-axis'),
		series1: v('--viz-series-1'),
		series2: v('--viz-series-2'),
		good: v('--viz-good'),
		neutral: v('--viz-neutral'),
		critical: v('--viz-critical'),
		cat: [v('--viz-cat-1'), v('--viz-cat-2'), v('--viz-cat-3')],
		font: v('--ion-font-family')
	};
}
