/** Derived statistics of /querying/statistics pairs. */
import type { Schema } from '#lib/api/index.js';

export type PairStatistics = Schema<'PairStatistics'>;

export interface PairSummary {
	source: string;
	target: string;
	completions: number;
	mean: number | null;
	std: number | null;
	min: number;
	max: number;
	total: number;
}

/** Mean and (population) standard deviation from the sums Siesta stores. */
export function summarizePair(p: PairStatistics): PairSummary {
	const n = Number(p.total_completions);
	const total = Number(p.total_duration);
	const mean = n > 0 ? total / n : null;
	const variance = n > 0 && mean !== null ? Number(p.sum_squared_duration) / n - mean * mean : null;
	return {
		source: p.source,
		target: p.target,
		completions: n,
		mean,
		std: variance === null ? null : Math.sqrt(Math.max(0, variance)),
		min: Number(p.min_duration),
		max: Number(p.max_duration),
		total
	};
}

/** An activity as a pattern token: a bare label if SeQL reads it as one, else a quoted string. */
export function activityToken(activity: string): string {
	return /^[A-Za-z_][A-Za-z0-9_:]*$/.test(activity)
		? activity
		: `"${activity.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}

/** Append an activity to a pattern. */
export function appendActivity(pattern: string, activity: string): string {
	const token = activityToken(activity);
	const p = pattern.trimEnd();
	return p ? `${p} ${token}` : token;
}

export const PATTERN_HELP: [string, string][] = [
	['placed shipped', 'shipped comes after placed, with anything in between'],
	[
		'placed paid packed* shipped',
		'packed any number of times or not at all (+ one or more, ? at most one)'
	],
	['placed (cancelled||shipped)', 'either activity follows'],
	['paid !packed shipped', 'packed does not occur between the two'],
	['placed[channel="web"] shipped', 'the placed event has that attribute value'],
	['placed[position=$1] shipped[position=$1+2]', 'shipped is exactly two positions after placed']
];
