import { describe, expect, it } from 'vitest';
import { countByCategory, ruleGraph } from './rules';

const rows = [
	{ category: 'ordered', template: 'response', source: 'paid', target: 'shipped', support: '0.6' },
	{
		category: 'ordered',
		template: 'precedence',
		source: 'paid',
		target: 'shipped',
		support: '0.9'
	},
	{
		category: 'negation',
		template: 'not_succession',
		source: 'shipped',
		target: 'paid',
		support: '0.5'
	},
	{ category: 'existential', template: 'exactly', source: 'placed', target: '', support: '1.0' }
];

describe('ruleGraph', () => {
	it('merges constraints into one edge per pair and category', () => {
		const g = ruleGraph(rows);
		expect(g.edges).toHaveLength(2);
		expect(g.edges[0]).toMatchObject({
			source: 'paid',
			target: 'shipped',
			category: 'ordered',
			templates: ['response', 'precedence'],
			support: 0.9
		});
		expect(g.nodes.find((n) => n.name === 'placed')?.unary).toEqual(['exactly']);
		expect(g.nodes.find((n) => n.name === 'paid')?.count).toBe(3);
	});
	it('keeps the strongest edges', () => {
		const g = ruleGraph(rows, 1);
		expect(g.edges).toHaveLength(1);
		expect(g.omitted).toBe(1);
		expect(g.nodes.map((n) => n.name).sort()).toEqual(['paid', 'placed', 'shipped']);
	});
});

describe('countByCategory', () => {
	it('counts rows', () => {
		expect(countByCategory(rows)).toEqual({ ordered: 2, negation: 1, existential: 1 });
	});
});
