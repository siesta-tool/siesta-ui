import { describe, expect, it } from 'vitest';
import fixture from './operators.fixture.json';
import { autoLayout, edgeGeometry, hasLayout, layoutTriggers } from './geometry';
import {
	bindOptions,
	canConnect,
	Catalog,
	defaultBind,
	edgeKind,
	outputType,
	parseEndpoint,
	removeNode,
	renameNode,
	specOf,
	stages,
	uniqueId,
	type OperatorsResponse,
	type PipelineSpec
} from './model';

const catalog = new Catalog(fixture as unknown as OperatorsResponse);

function spec(): PipelineSpec {
	return {
		name: 'Test',
		triggers: [],
		nodes: [
			{ id: 'src', operator: 'source.log', params: { log_name: 'orders' } },
			{ id: 'mine', operator: 'mining.run', params: {} },
			{ id: 'rare', operator: 'analyser.rare_rules', params: {} },
			{ id: 'bn', operator: 'analyser.bottlenecks', params: {} },
			{ id: 'td', operator: 'analyser.temporal_deviations', params: {} },
			{ id: 'slow', operator: 'condition.threshold', params: {} },
			{ id: 'keep', operator: 'sink.result', params: {} }
		],
		edges: [
			{ from: 'src.log', to: 'mine.log' },
			{ from: 'src.log', to: 'rare.log' },
			{ from: 'src.log', to: 'bn.log' },
			{ from: 'mine.constraints', to: 'rare.constraints' },
			{ from: 'bn.table', to: 'slow.input' }
		]
	};
}

describe('endpoints', () => {
	it('parses nodes, ports and parameters', () => {
		expect(parseEndpoint('bn')).toEqual({ node: 'bn' });
		expect(parseEndpoint('bn.table')).toEqual({ node: 'bn', port: 'table' });
		expect(parseEndpoint('td.param:activity_pairs')).toEqual({
			node: 'td',
			param: 'activity_pairs'
		});
		expect(parseEndpoint('td.param:query.pattern')).toEqual({ node: 'td', param: 'query.pattern' });
	});

	it('tells the kinds of edge apart', () => {
		expect(edgeKind({ from: 'a.table', to: 'b.input' })).toBe('data');
		expect(edgeKind({ from: 'a.table', to: 'b.param:x', bind: { as: 'list' } })).toBe('binding');
		expect(edgeKind({ from: 'a', to: 'b', kind: 'after' })).toBe('after');
	});
});

describe('connections', () => {
	it('accepts matching types and refuses others', () => {
		const s = spec();
		expect(
			canConnect(catalog, s, { node: 'src', port: 'log' }, { node: 'td', port: 'log' })
		).toEqual({
			ok: true
		});
		const wrong = canConnect(
			catalog,
			s,
			{ node: 'bn', port: 'table' },
			{ node: 'td', port: 'log' }
		);
		expect(wrong.ok).toBe(false);
	});

	it('replaces the edge of an input that takes one', () => {
		const s = spec();
		s.nodes.push({ id: 'src2', operator: 'source.log', params: { log_name: 'other' } });
		const c = canConnect(catalog, s, { node: 'src2', port: 'log' }, { node: 'bn', port: 'log' });
		expect(c).toEqual({ ok: true, replaces: 2 });
	});

	it('lets several edges into a sink', () => {
		const s = spec();
		s.edges.push({ from: 'rare.table', to: 'keep.input' });
		const c = canConnect(
			catalog,
			s,
			{ node: 'bn', port: 'table' },
			{ node: 'keep', port: 'input' }
		);
		expect(c).toEqual({ ok: true });
	});

	it('refuses cycles', () => {
		const s = spec();
		// rare is downstream of mine: rare -> mine would close a cycle (via an after edge too).
		s.nodes.push({ id: 'cond', operator: 'condition.threshold', params: {} });
		s.edges.push({ from: 'rare.table', to: 'cond.input' });
		s.edges.push({ from: 'cond', to: 'mine', kind: 'after' });
		const c = canConnect(
			catalog,
			s,
			{ node: 'mine', port: 'table' },
			{ node: 'cond', port: 'input' }
		);
		expect(c.ok).toBe(false);
	});

	it("resolves a condition's pass output to its input's type", () => {
		const s = spec();
		expect(outputType(catalog, s, 'slow', 'pass')).toBe('table');
		s.edges = s.edges.filter((e) => e.to !== 'slow.input');
		expect(outputType(catalog, s, 'slow', 'pass')).toBeNull();
		const c = canConnect(
			catalog,
			s,
			{ node: 'slow', port: 'pass' },
			{ node: 'keep', port: 'input' }
		);
		expect(c.ok).toBe(false);
	});
});

describe('bindings', () => {
	it('offers the parameters whose shapes a table can produce', () => {
		const s = spec();
		const opts = bindOptions(catalog, s, { node: 'bn', port: 'table' }, 'td');
		const pairs = opts.find((o) => o.param === 'activity_pairs');
		expect(pairs?.shapes).toEqual(['pairs']);
		// separating_groups accepts list and trace_group; a table produces only list.
		expect(opts.find((o) => o.param === 'separating_groups')?.shapes).toEqual(['list']);
	});

	it('offers trace groups from traces', () => {
		const s = spec();
		s.nodes.push({ id: 'det', operator: 'query.detection', params: {} });
		s.edges.push({ from: 'src.log', to: 'det.log' });
		const opts = bindOptions(catalog, s, { node: 'det', port: 'traces' }, 'td');
		expect(opts.find((o) => o.param === 'separating_groups')?.shapes).toEqual([
			'list',
			'trace_group'
		]);
	});

	it('starts pairs on the source and target columns', () => {
		expect(defaultBind(['source', 'target', 'support'], 'pairs')).toEqual({
			as: 'pairs',
			columns: ['source', 'target']
		});
		expect(defaultBind([], 'value')).toEqual({ as: 'value' });
	});
});

describe('editing', () => {
	it('finds a free id', () => {
		expect(uniqueId('bn', ['src'])).toBe('bn');
		expect(uniqueId('bn', ['bn', 'bn_2'])).toBe('bn_3');
	});

	it('renames a node and its edges', () => {
		const s = spec();
		s.edges.push({ from: 'bn.table', to: 'td.param:activity_pairs', bind: { as: 'pairs' } });
		renameNode(s, 'bn', 'slowest');
		expect(s.nodes.some((n) => n.id === 'slowest')).toBe(true);
		expect(s.edges.filter((e) => e.from.startsWith('slowest.')).length).toBe(2);
		expect(s.edges.some((e) => e.to === 'slowest.log')).toBe(true);
	});

	it('removes a node with its edges', () => {
		const s = spec();
		removeNode(s, 'mine');
		expect(s.edges.some((e) => e.from.startsWith('mine') || e.to.startsWith('mine'))).toBe(false);
	});

	it('keeps only the keys of a definition', () => {
		const s = specOf({ id: 'x', version: 3, name: 'N', nodes: [], edges: [], created_at: 't' });
		expect(Object.keys(s).sort()).toEqual(['edges', 'name', 'nodes', 'triggers']);
	});
});

describe('layout', () => {
	it('puts each node one stage after its predecessors', () => {
		const st = stages(spec());
		expect(st.get('src')).toBe(0);
		expect(st.get('mine')).toBe(1);
		expect(st.get('rare')).toBe(2);
		expect(st.get('slow')).toBe(2);
	});

	it('lays out every node left to right, and the triggers left of them', () => {
		const s = spec();
		s.triggers.push({ id: 'hourly', type: 'schedule', cron: '0 * * * *' });
		autoLayout(catalog, s);
		expect(hasLayout(s)).toBe(true);
		const x = (id: string) => s.nodes.find((n) => n.id === id)!.ui!.x!;
		expect(x('src')).toBeLessThan(x('mine'));
		expect(x('mine')).toBeLessThan(x('rare'));
		expect(s.ui?.triggers?.hourly.x).toBeLessThan(x('src'));
	});

	it('drops the positions of removed triggers', () => {
		const s = spec();
		s.ui = { triggers: { gone: { x: 0, y: 0 } } };
		layoutTriggers(s);
		expect(s.ui.triggers).toEqual({});
	});

	it('draws bindings into the top of the target', () => {
		const s = spec();
		autoLayout(catalog, s);
		const g = edgeGeometry(catalog, s, {
			from: 'bn.table',
			to: 'td.param:activity_pairs',
			bind: { as: 'pairs' }
		});
		const td = s.nodes.find((n) => n.id === 'td')!;
		expect(g?.kind).toBe('binding');
		expect(g?.to.y).toBe(td.ui!.y);
	});
});
