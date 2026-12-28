/**
 * Where things are on the canvas. The notation borrows from BPMN:
 *
 *   trigger       start event   a thin circle, left of the log sources
 *   source.log    data store    a cylinder
 *   methods       task          a rounded rectangle, inputs left and outputs right
 *   condition     gateway       a diamond: input left, `pass` right, `alert` up, `changes` down
 *   sink          end event     a thick circle
 *
 * Data flows are solid arrows coloured by type, bindings are dashed arrows into the top of a
 * task (its parameters), and "after" edges are dotted arcs below the nodes.
 */
import {
	Catalog,
	edgeKind,
	parseEndpoint,
	stages,
	type Category,
	type EdgeSpec,
	type NodeSpec,
	type Operator,
	type PipelineSpec
} from './model';

export type Shape = 'store' | 'task' | 'gateway' | 'end';

export interface Point {
	x: number;
	y: number;
}

export interface Box extends Point {
	w: number;
	h: number;
}

export const GRID = 20;
export const TASK_WIDTH = 188;

export function shapeOf(category: Category | undefined): Shape {
	switch (category) {
		case 'source':
			return 'store';
		case 'condition':
			return 'gateway';
		case 'sink':
			return 'end';
		default:
			return 'task';
	}
}

/** The size of a node's shape (gateways and events carry their label below, outside it). */
export function sizeOf(op: Operator | undefined): { w: number; h: number } {
	switch (shapeOf(op?.category)) {
		case 'store':
			return { w: 132, h: 80 };
		case 'gateway':
			return { w: 76, h: 76 };
		case 'end':
			return { w: 60, h: 60 };
		default: {
			const ports = Math.max(op?.inputs.length ?? 1, op?.outputs.length ?? 1, 1);
			return { w: TASK_WIDTH, h: Math.max(68, 30 + ports * 22) };
		}
	}
}

/** Size of a trigger (start event). */
export const TRIGGER_SIZE = 48;

export function boxOf(node: NodeSpec, op: Operator | undefined): Box {
	return { x: node.ui?.x ?? 0, y: node.ui?.y ?? 0, ...sizeOf(op) };
}

/** Offset of each port within its node's box. */
function spread(i: number, n: number, length: number): number {
	return (length / (n + 1)) * (i + 1);
}

export function inputAnchor(op: Operator | undefined, port: string): Point {
	const { h } = sizeOf(op);
	const inputs = op?.inputs ?? [];
	const i = Math.max(
		0,
		inputs.findIndex((p) => p.name === port)
	);
	if (shapeOf(op?.category) !== 'task') return { x: 0, y: h / 2 };
	return { x: 0, y: spread(i, inputs.length || 1, h) };
}

export function outputAnchor(op: Operator | undefined, port: string): Point {
	const { w, h } = sizeOf(op);
	const outputs = op?.outputs ?? [];
	const i = Math.max(
		0,
		outputs.findIndex((p) => p.name === port)
	);
	switch (shapeOf(op?.category)) {
		case 'gateway':
			if (port === 'alert') return { x: w / 2, y: 0 };
			if (port === 'changes') return { x: w / 2, y: h };
			return { x: w, y: h / 2 };
		case 'store':
		case 'end':
			return { x: w, y: h / 2 };
		default:
			return { x: w, y: spread(i, outputs.length || 1, h) };
	}
}

/** Where bindings end: the top of a task, where its parameters are. */
export function paramDock(op: Operator | undefined): Point {
	return { x: sizeOf(op).w / 2, y: 0 };
}

/** Where "after" edges start and end: the bottom of a node. */
export function afterDock(op: Operator | undefined): Point {
	const { w, h } = sizeOf(op);
	return { x: w / 2, y: h };
}

const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });

export interface EdgeGeometry {
	from: Point;
	to: Point;
	path: string;
	mid: Point;
	kind: ReturnType<typeof edgeKind>;
}

function cubic(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
	const u = 1 - t;
	return {
		x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
		y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y
	};
}

/** A curve between two points; `endDir` is the direction the curve arrives in. */
export function curve(
	from: Point,
	to: Point,
	endDir: 'right' | 'down' | 'up' = 'right',
	startDir: 'right' | 'down' | 'up' = 'right'
) {
	const dx = Math.max(40, Math.abs(to.x - from.x) / 2);
	const dy = Math.max(40, Math.abs(to.y - from.y) / 2);
	const c1 =
		startDir === 'right'
			? { x: from.x + dx, y: from.y }
			: startDir === 'down'
				? { x: from.x, y: from.y + dy }
				: { x: from.x, y: from.y - dy };
	const c2 =
		endDir === 'right'
			? { x: to.x - dx, y: to.y }
			: endDir === 'down'
				? { x: to.x, y: to.y - dy }
				: { x: to.x, y: to.y + dy };
	return {
		path: `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`,
		mid: cubic(from, c1, c2, to, 0.5)
	};
}

/** The geometry of an edge, or null if one of its nodes is missing. */
export function edgeGeometry(
	catalog: Catalog,
	spec: PipelineSpec,
	edge: EdgeSpec
): EdgeGeometry | null {
	const a = parseEndpoint(edge.from);
	const b = parseEndpoint(edge.to);
	const na = spec.nodes.find((n) => n.id === a.node);
	const nb = spec.nodes.find((n) => n.id === b.node);
	if (!na || !nb) return null;
	const oa = catalog.op(na.operator);
	const ob = catalog.op(nb.operator);
	const ba = boxOf(na, oa);
	const bb = boxOf(nb, ob);
	const kind = edgeKind(edge);
	if (kind === 'after') {
		const from = add(ba, afterDock(oa));
		const to = add(bb, afterDock(ob));
		const drop = Math.max(50, Math.abs(to.x - from.x) / 4);
		const c1 = { x: from.x, y: from.y + drop };
		const c2 = { x: to.x, y: to.y + drop };
		return {
			from,
			to,
			kind,
			path: `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`,
			mid: cubic(from, c1, c2, to, 0.5)
		};
	}
	const outPort = a.port ?? '';
	const from = add(ba, outputAnchor(oa, outPort));
	const startDir =
		shapeOf(oa?.category) === 'gateway' && outPort === 'alert'
			? 'up'
			: shapeOf(oa?.category) === 'gateway' && outPort === 'changes'
				? 'down'
				: 'right';
	if (kind === 'binding') {
		const to = add(bb, paramDock(ob));
		if (from.y <= to.y - 20) return { from, to, kind, ...curve(from, to, 'down', startDir) };
		// The source is level with or below the target: rise left of the target, then come down
		// onto its top, so that the curve does not cross the node.
		const rise = Math.max(50, (from.y - to.y) / 2 + 40);
		const c1 = { x: from.x + Math.max(40, (to.x - from.x) / 3), y: from.y };
		const c2 = { x: Math.min(to.x - bb.w / 2 - 30, from.x + 60), y: to.y - rise };
		return {
			from,
			to,
			kind,
			path: `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`,
			mid: cubic(from, c1, c2, to, 0.5)
		};
	}
	const to = add(bb, inputAnchor(ob, b.port ?? ''));
	return { from, to, kind, ...curve(from, to, 'right', startDir) };
}

export const snap = (v: number) => Math.round(v / GRID) * GRID;

/** Bounds of the nodes and triggers, or null for an empty canvas. */
export function bounds(catalog: Catalog, spec: PipelineSpec): Box | null {
	const boxes: Box[] = spec.nodes.map((n) => boxOf(n, catalog.op(n.operator)));
	for (const t of spec.triggers) {
		const p = spec.ui?.triggers?.[t.id];
		if (p) boxes.push({ ...p, w: TRIGGER_SIZE, h: TRIGGER_SIZE });
	}
	if (!boxes.length) return null;
	const x = Math.min(...boxes.map((b) => b.x));
	const y = Math.min(...boxes.map((b) => b.y));
	const r = Math.max(...boxes.map((b) => b.x + b.w));
	const btm = Math.max(...boxes.map((b) => b.y + b.h + 30)); // labels below shapes
	return { x, y, w: r - x, h: btm - y };
}

const COLUMN = 250;
const GAP = 56;

/**
 * Lay the nodes out left to right by stage; within a stage, in the order of their predecessors
 * (barycentre). Triggers go in a column left of everything.
 */
export function autoLayout(catalog: Catalog, spec: PipelineSpec): void {
	const stage = stages(spec);
	const columns: NodeSpec[][] = [];
	for (const n of spec.nodes) (columns[stage.get(n.id) ?? 0] ??= []).push(n);
	const y = new Map<string, number>();
	const preds = new Map<string, string[]>();
	for (const e of spec.edges) {
		const a = parseEndpoint(e.from).node;
		const b = parseEndpoint(e.to).node;
		preds.set(b, [...(preds.get(b) ?? []), a]);
	}
	const heights = columns.map((col) =>
		col.reduce((s, n) => s + sizeOf(catalog.op(n.operator)).h + GAP, -GAP)
	);
	const tallest = Math.max(0, ...heights);
	const x0 = spec.triggers.length ? 200 : 40;
	columns.forEach((col, ci) => {
		if (!col) return;
		if (ci > 0) {
			const centre = (n: NodeSpec) => {
				const ps = (preds.get(n.id) ?? []).filter((p) => y.has(p));
				return ps.length ? ps.reduce((s, p) => s + y.get(p)!, 0) / ps.length : Infinity;
			};
			col.sort((a, b) => centre(a) - centre(b));
		}
		let top = 40 + (tallest - heights[ci]) / 2;
		for (const n of col) {
			const { w, h } = sizeOf(catalog.op(n.operator));
			// Centre narrow shapes in the column of a task.
			n.ui = { ...n.ui, x: snap(x0 + ci * COLUMN + (TASK_WIDTH - w) / 2), y: snap(top) };
			y.set(n.id, top + h / 2);
			top += h + GAP;
		}
	});
	layoutTriggers(spec, true);
}

/** Place triggers that have no position (all of them with `all`) left of the sources. */
export function layoutTriggers(spec: PipelineSpec, all = false): void {
	const ui = (spec.ui ??= {});
	const positions = (ui.triggers ??= {});
	const nodes = spec.nodes.filter((n) => n.ui?.x !== undefined);
	const left = nodes.length ? Math.min(...nodes.map((n) => n.ui!.x!)) : 200;
	const sources = nodes.filter((n) => n.operator === 'source.log');
	const centre = sources.length
		? sources.reduce((s, n) => s + (n.ui!.y ?? 0), 0) / sources.length + 40
		: 120;
	const count = spec.triggers.length;
	spec.triggers.forEach((t, i) => {
		if (!all && positions[t.id]) return;
		positions[t.id] = {
			x: snap(left - 150),
			y: snap(centre - TRIGGER_SIZE / 2 + (i - (count - 1) / 2) * 120)
		};
	});
	for (const id of Object.keys(positions)) {
		if (!spec.triggers.some((t) => t.id === id)) delete positions[id];
	}
}

/** Whether every node has a position. */
export function hasLayout(spec: PipelineSpec): boolean {
	return spec.nodes.every((n) => typeof n.ui?.x === 'number' && typeof n.ui?.y === 'number');
}
