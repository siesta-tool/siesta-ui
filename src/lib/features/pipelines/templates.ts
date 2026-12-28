/** Pipelines to start from, on the log the user is working on. */
import type { PipelineSpec } from './model';

export interface Template {
	id: string;
	title: string;
	about: string;
	build: (log: { namespace: string; log: string }) => PipelineSpec;
}

const source = (log: { namespace: string; log: string }) => ({
	id: 'src',
	operator: 'source.log',
	params: {
		log_name: log.log,
		...(log.namespace !== 'siesta' ? { storage_namespace: log.namespace } : {})
	}
});

export const TEMPLATES: Template[] = [
	{
		id: 'blank',
		title: 'Blank',
		about: 'A log source, and nothing else yet',
		build: (log) => ({ name: 'New pipeline', triggers: [], nodes: [source(log)], edges: [] })
	},
	{
		id: 'bottlenecks',
		title: 'Bottleneck alert',
		about: 'Every hour, alert when a transition becomes a bottleneck',
		build: (log) => ({
			name: `Bottlenecks of ${log.log}`,
			description:
				'Raises an alert when a new bottleneck appears, and keeps the table of bottlenecks',
			triggers: [{ id: 'hourly', type: 'schedule', cron: '0 * * * *' }],
			nodes: [
				source(log),
				{ id: 'bottlenecks', operator: 'analyser.bottlenecks', params: { top_k: 10 } },
				{
					id: 'new_bottleneck',
					operator: 'condition.change',
					params: {
						mode: 'rows',
						key_columns: ['source', 'target'],
						fire_on: 'new',
						message: '{new} new bottleneck(s) in {pipeline}'
					}
				},
				{ id: 'keep', operator: 'sink.result', params: { name: 'bottlenecks' } }
			],
			edges: [
				{ from: 'src.log', to: 'bottlenecks.log' },
				{ from: 'bottlenecks.table', to: 'new_bottleneck.input' },
				{ from: 'bottlenecks.table', to: 'keep.input' },
				{ from: 'new_bottleneck.alert', to: 'keep.input' }
			]
		})
	},
	{
		id: 'rules',
		title: 'Incremental rules',
		about: 'Mine new events as they arrive, and list the rare rules',
		build: (log) => ({
			name: `Rules of ${log.log}`,
			description: 'Mining stays incremental; the rare rules reuse its constraints',
			triggers: [
				{
					id: 'new_events',
					type: 'data',
					log_name: log.log,
					storage_namespace: log.namespace,
					min_new_events: 100,
					debounce_seconds: 60
				}
			],
			nodes: [
				source(log),
				{ id: 'mine', operator: 'mining.run', params: { categories: ['ordered'] } },
				{ id: 'rare', operator: 'analyser.rare_rules', params: { support_threshold: 0.05 } },
				{ id: 'keep', operator: 'sink.result', params: { name: 'rare_rules' } }
			],
			edges: [
				{ from: 'src.log', to: 'mine.log' },
				{ from: 'src.log', to: 'rare.log' },
				{ from: 'mine.constraints', to: 'rare.constraints' },
				{ from: 'rare.table', to: 'keep.input' }
			]
		})
	},
	{
		id: 'watch',
		title: 'Full watch',
		about: 'Mining, rare rules, bottlenecks fed into temporal deviations, and an alert',
		build: (log) => ({
			name: `${log.log} watch`,
			description:
				'Reuses incremental mining for rare rules, watches bottlenecks and tests them for temporal deviations',
			triggers: [
				{ id: 'hourly', type: 'schedule', cron: '0 * * * *' },
				{
					id: 'new_events',
					type: 'data',
					log_name: log.log,
					storage_namespace: log.namespace,
					min_new_events: 100,
					debounce_seconds: 60
				}
			],
			nodes: [
				source(log),
				{ id: 'mine', operator: 'mining.run', params: { categories: ['ordered'] } },
				{ id: 'rare', operator: 'analyser.rare_rules', params: { support_threshold: 0.05 } },
				{ id: 'bn', operator: 'analyser.bottlenecks', params: { support_threshold: 0.1 } },
				{ id: 'td', operator: 'analyser.temporal_deviations', params: {} },
				{
					id: 'slow',
					operator: 'condition.threshold',
					params: {
						metric: { agg: 'count' },
						op: '>=',
						value: 1,
						severity: 'warning',
						message: '{value} bottleneck(s) in {pipeline}'
					}
				},
				{ id: 'keep', operator: 'sink.result', params: { name: 'insights' } }
			],
			edges: [
				{ from: 'src.log', to: 'mine.log' },
				{ from: 'src.log', to: 'rare.log' },
				{ from: 'src.log', to: 'bn.log' },
				{ from: 'src.log', to: 'td.log' },
				{ from: 'mine.constraints', to: 'rare.constraints' },
				{
					from: 'bn.table',
					to: 'td.param:activity_pairs',
					bind: { as: 'pairs', columns: ['source', 'target'], limit: 10 }
				},
				{ from: 'bn.table', to: 'slow.input' },
				{ from: 'rare.table', to: 'keep.input' },
				{ from: 'td.table', to: 'keep.input' },
				{ from: 'slow.alert', to: 'keep.input' }
			]
		})
	}
];

/** sessionStorage key of a definition imported on the list page, opened by /pipelines/new. */
export const IMPORT_KEY = 'siesta-ui:pipeline-import';
