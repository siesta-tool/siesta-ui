/** The analyser endpoints, as the Analysis pages present them. */
import {
	analyticsOutline,
	gitBranchOutline,
	gitCompareOutline,
	gitMergeOutline,
	hourglassOutline,
	layersOutline,
	reloadOutline,
	shapesOutline,
	speedometerOutline,
	statsChartOutline,
	timeOutline,
	warningOutline
} from 'ionicons/icons';
import type { FieldSpec } from '#lib/api/forms.js';
import type { TaskOperationId } from '#lib/api/index.js';
import { opts, type FieldHints } from '#lib/features/form/hints.js';
import type { RawValues } from '#lib/features/form/values.js';

export type AnalysisGroup = 'Analysis' | 'Group comparison' | 'Process models';

export interface AnalysisMethod {
	/** URL segment: /analysis/<id>. */
	id: string;
	operation: TaskOperationId;
	title: string;
	group: AnalysisGroup;
	summary: string;
	icon: string;
	/** Fields shown up front. */
	primary: string[];
	hints?: FieldHints;
	/** Starting values that differ from the contract's defaults. */
	initial?: RawValues;
	/** Inputs that make up the request's method_params object (hidden as raw JSON). */
	methodParams?: FieldSpec[];
	hide?: string[];
}

const field = (
	name: string,
	kind: FieldSpec['kind'],
	title: string,
	description: string,
	def: unknown
): FieldSpec => ({
	name,
	kind,
	title,
	description,
	default: def,
	nullable: false,
	required: false
});

const grouping: FieldHints = {
	grouping_key: {
		placeholder: 'trace_id',
		help: 'Attribute key(s) that define a group; comma-separated. Empty: traces.'
	},
	grouping_value: {
		placeholder: 'all groups',
		help: 'Only groups with these values of the grouping key; comma-separated.'
	},
	end_time: {
		placeholder: 'none',
		help: 'Attribute key holding the end timestamp of an event. Empty: time to the next event.'
	}
};

const comparison: FieldHints = {
	separating_key: { help: 'The column or attribute whose value labels each trace.' },
	separating_groups: {
		placeholder: 'e.g. fail, error; rejected',
		help: 'Values that make up group 1, comma-separated; separate several groups with ";". Every other trace is group 0.'
	}
};

const processModel = (
	id: string,
	title: string,
	summary: string,
	icon: string,
	op: TaskOperationId
): AnalysisMethod => ({
	id,
	operation: op,
	title,
	group: 'Process models',
	summary,
	icon,
	primary: ['output_format', 'noise_threshold', 'min_timestamp', 'end_time'],
	initial: { output_format: 'png' },
	hints: {
		output_format: {
			label: 'Output',
			options: opts(
				['png', 'Image (PNG)'],
				['html', 'Interactive graph (HTML)'],
				['model', 'Model file']
			),
			help: 'The model file (.bpmn, .pnml or .xml) opens in process-mining tools.'
		},
		end_time: grouping.end_time
	}
});

export const METHODS: AnalysisMethod[] = [
	{
		id: 'durations',
		operation: 'analyser_durations',
		title: 'Durations',
		group: 'Analysis',
		summary: 'Time spent per activity, or per group such as a trace or customer.',
		icon: timeOutline,
		primary: ['duration_mode', 'grouping_key', 'grouping_value', 'end_time', 'per_group'],
		hints: {
			...grouping,
			duration_mode: { options: opts(['activity', 'Per activity'], ['group', 'Per group']) },
			per_group: { showIf: (v) => v.duration_mode !== 'group' }
		}
	},
	{
		id: 'bottlenecks',
		operation: 'analyser_bottlenecks',
		title: 'Bottlenecks',
		group: 'Analysis',
		summary: 'Transitions between activities that take unusually long.',
		icon: hourglassOutline,
		primary: [
			'top_k',
			'order_by',
			'zscore_threshold',
			'support_threshold',
			'grouping_key',
			'end_time'
		],
		hints: {
			...grouping,
			order_by: {
				options: opts(
					['impact_score', 'Impact score'],
					['avg_duration_sec', 'Average duration'],
					['median_duration_sec', 'Median duration']
				)
			}
		}
	},
	{
		id: 'directly-follows',
		operation: 'analyser_directly_follows',
		title: 'Directly-follows',
		group: 'Analysis',
		summary: 'Pairs of consecutive activities, with counts and durations.',
		icon: gitMergeOutline,
		primary: ['support_threshold', 'filter_out', 'include_traces', 'end_time'],
		hints: { end_time: grouping.end_time }
	},
	{
		id: 'loops',
		operation: 'analyser_loop_detection',
		title: 'Loops',
		group: 'Analysis',
		summary: 'Self-loops, back-and-forth loops and repeated blocks of activities.',
		icon: reloadOutline,
		primary: [
			'top_k',
			'support_threshold',
			'max_pattern_length',
			'grouping_key',
			'include_repeats',
			'with_time_stats'
		],
		hints: {
			...grouping,
			max_pattern_length: { placeholder: 'default: 8; or auto' },
			with_distribution: { showIf: (v) => v.with_time_stats !== false }
		}
	},
	{
		id: 'attribute-deviations',
		operation: 'analyser_attribute_deviations',
		title: 'Attribute deviations',
		group: 'Analysis',
		summary: 'Attribute values that are rare or out of range for their context.',
		icon: warningOutline,
		primary: [
			'steps',
			'surprise_threshold',
			'zscore_threshold',
			'support_threshold',
			'output_format'
		],
		hints: {
			steps: { placeholder: '0, 1, 2, 3, 4' },
			output_format: {
				options: opts(['json', 'Table'], ['csv', 'CSV file'], ['html', 'HTML report'])
			}
		}
	},
	{
		id: 'temporal-deviations',
		operation: 'analyser_temporal_deviations',
		title: 'Temporal deviations',
		group: 'Group comparison',
		summary: 'Durations between activities that tell two groups of traces apart.',
		icon: speedometerOutline,
		primary: [
			'separating_key',
			'separating_groups',
			'activity_pairs',
			'max_auto_pairs',
			'top_k_per_pair'
		],
		hints: {
			...comparison,
			activity_pairs: {
				placeholder: 'e.g. placed, shipped; paid, shipped',
				help: 'Source and target activity of each pair, separated by ";". Empty: the most frequent pairs.'
			}
		}
	},
	{
		id: 'ngrams',
		operation: 'analyser_ngrams',
		title: 'N-grams',
		group: 'Group comparison',
		summary: 'Sequences of n activities that are frequent in one group and not the other.',
		icon: shapesOutline,
		primary: ['separating_key', 'separating_groups', 'n', 'support_threshold'],
		hints: comparison,
		hide: ['method_params'],
		methodParams: [field('n', 'integer', 'N', 'Length of the activity sequences.', 2)]
	},
	{
		id: 'rare-rules',
		operation: 'analyser_rare_rules',
		title: 'Rare rules',
		group: 'Group comparison',
		summary: 'Ordering rules that hold in one group but are rare overall.',
		icon: gitBranchOutline,
		primary: ['separating_key', 'separating_groups', 'support_threshold'],
		hints: comparison,
		hide: ['method_params']
	},
	{
		id: 'targeted-rules',
		operation: 'analyser_targeted_rules',
		title: 'Targeted rules',
		group: 'Group comparison',
		summary: 'Ordering rules that characterise one target group.',
		icon: gitCompareOutline,
		primary: [
			'separating_key',
			'separating_groups',
			'target_label',
			'filtering_support',
			'support_threshold'
		],
		hints: comparison,
		hide: ['method_params'],
		methodParams: [
			field(
				'target_label',
				'integer',
				'Target group',
				'The group whose rules to find: 1 (the listed values) or 0 (all others).',
				1
			),
			field(
				'filtering_support',
				'number',
				'Filtering support',
				'Keep rules whose support in the other group is at most this.',
				1
			)
		]
	},
	processModel(
		'dfg',
		'Directly-follows graph',
		'A map of the process from consecutive activities.',
		analyticsOutline,
		'analyser_dfg_model'
	),
	processModel(
		'bpmn',
		'BPMN model',
		'A BPMN process model discovered from the log.',
		layersOutline,
		'analyser_bpmn'
	),
	processModel(
		'petri-net',
		'Petri net',
		'A Petri net discovered from the log.',
		statsChartOutline,
		'analyser_petri_net'
	)
];

export const GROUPS: { group: AnalysisGroup; about: string }[] = [
	{ group: 'Analysis', about: 'Measure the time, flow and data of a log.' },
	{
		group: 'Group comparison',
		about: 'Split traces into groups by an attribute and compare them.'
	},
	{
		group: 'Process models',
		about: 'Discover a model of the process, as an image, an interactive graph or a file.'
	}
];

export function methodById(id: string): AnalysisMethod | undefined {
	return METHODS.find((m) => m.id === id);
}

/** The method page of an analyser endpoint path, e.g. "/analyser/bpmn". */
export function methodForPath(path: string): AnalysisMethod | undefined {
	return METHODS.find((m) => path === `/analyser/${m.operation.replace('analyser_', '')}`);
}
