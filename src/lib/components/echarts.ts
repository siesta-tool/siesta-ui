/** ECharts with only the parts the UI uses; loaded on demand by EChart.svelte. */
import * as echarts from 'echarts/core';
import { BarChart, GraphChart, LineChart } from 'echarts/charts';
import {
	AriaComponent,
	GridComponent,
	LegendComponent,
	TooltipComponent
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
	BarChart,
	LineChart,
	GraphChart,
	GridComponent,
	TooltipComponent,
	LegendComponent,
	AriaComponent,
	CanvasRenderer
]);

export { echarts };
