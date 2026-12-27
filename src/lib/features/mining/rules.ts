/**
 * Mined constraints (rows of /mining/run, all values strings) as a graph: activities are nodes,
 * and constraints between two activities are edges, one per pair and category.
 */
import { toText } from '#lib/util/text.js';

export type Row = Record<string, unknown>;

/** Categories whose constraints relate two activities, in the order of their chart colors. */
export const PAIR_CATEGORIES = ['ordered', 'unordered', 'negation'] as const;
export type PairCategory = (typeof PAIR_CATEGORIES)[number];

export interface RuleEdge {
	source: string;
	target: string;
	category: PairCategory;
	templates: string[];
	/** Highest support among the edge's constraints. */
	support: number;
}

export interface RuleNode {
	name: string;
	/** Constraints that involve the activity. */
	count: number;
	/** Single-activity constraints (positional, existential) on it. */
	unary: string[];
}

const str = (v: unknown) => toText(v, '');
const num = (v: unknown) => {
	const n = Number(v);
	return Number.isFinite(n) ? n : 0;
};

export function isPairCategory(c: string): c is PairCategory {
	return (PAIR_CATEGORIES as readonly string[]).includes(c);
}

export function ruleGraph(
	rows: Row[],
	maxEdges = 150
): { nodes: RuleNode[]; edges: RuleEdge[]; omitted: number } {
	const edges = new Map<string, RuleEdge>();
	const nodes = new Map<string, RuleNode>();
	const node = (name: string) => {
		let n = nodes.get(name);
		if (!n) nodes.set(name, (n = { name, count: 0, unary: [] }));
		return n;
	};

	for (const r of rows) {
		const category = str(r.category);
		const source = str(r.source);
		const target = str(r.target);
		const template = str(r.template);
		if (!source) continue;
		if (isPairCategory(category) && target) {
			const key = `${category}\u0000${source}\u0000${target}`;
			const e = edges.get(key);
			if (e) {
				e.templates.push(template);
				e.support = Math.max(e.support, num(r.support));
			} else {
				edges.set(key, {
					source,
					target,
					category,
					templates: [template],
					support: num(r.support)
				});
			}
			node(source).count++;
			if (target !== source) node(target).count++;
		} else {
			const n = node(source);
			n.count++;
			n.unary.push(template);
		}
	}

	const all = [...edges.values()].sort((a, b) => b.support - a.support);
	const kept = all.slice(0, maxEdges);
	const used = new Set(kept.flatMap((e) => [e.source, e.target]));
	return {
		nodes: [...nodes.values()].filter((n) => used.has(n.name) || n.unary.length),
		edges: kept,
		omitted: all.length - kept.length
	};
}

/** Count of rows per category. */
export function countByCategory(rows: Row[]): Record<string, number> {
	const out: Record<string, number> = {};
	for (const r of rows) {
		const c = str(r.category) || 'other';
		out[c] = (out[c] ?? 0) + 1;
	}
	return out;
}
