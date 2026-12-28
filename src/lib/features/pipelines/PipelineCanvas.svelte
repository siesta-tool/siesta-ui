<!--
	The canvas of the pipeline editor: nodes as HTML (so that they can hold icons and text) over
	an SVG layer of edges, both in one transformed "world". Pan by dragging the background or
	scrolling, zoom with Ctrl/⌘ + scroll or the controls.

	Connections are drawn from an output port: onto an input to pass data, onto the top of a task
	to bind one of its parameters, onto a node to choose, or onto empty space to append a step
	that takes the output.
-->
<script lang="ts">
	import { toText } from '#lib/util/text.js';
	import {
		addOutline,
		alertCircle,
		banOutline,
		checkmarkCircle,
		closeCircle,
		contractOutline,
		gitNetworkOutline,
		removeOutline,
		searchOutline,
		syncOutline,
		warning
	} from 'ionicons/icons';
	import type { NodeRunState, RunStatus } from './api';
	import type { PipelineEditor } from './editor.svelte';
	import {
		TRIGGER_SIZE,
		boxOf,
		bounds,
		edgeGeometry,
		inputAnchor,
		outputAnchor,
		paramDock,
		shapeOf,
		sizeOf,
		snap
	} from './geometry';
	import {
		bindOptions,
		canConnect,
		edgeKind,
		outputType,
		parseEndpoint,
		wouldCycle,
		type BindOption,
		type BindShape,
		type Check,
		type NodeSpec,
		type Operator,
		type TriggerType
	} from './model';
	import { CATEGORIES, CATEGORY_ORDER, TRIGGERS, describeTrigger, operatorIcon } from './notation';

	let {
		editor,
		run = null,
		readonly = false,
		onaddsource,
		onaddoperator
	}: {
		editor: PipelineEditor;
		/** The run shown on the nodes, if any. */
		run?: RunStatus | null;
		readonly?: boolean;
		/** Called by the empty canvas's button. */
		onaddsource?: () => void;
		/** Adds a node (with default parameters); returns its id. */
		onaddoperator?: (operator: string, at: { x: number; y: number }) => string;
	} = $props();

	const DRAG_TYPE = 'application/x-siesta-pipeline';
	const catalog = $derived(editor.catalog);
	const spec = $derived(editor.spec);
	const vp = $derived(editor.viewport);

	let el = $state<HTMLDivElement>();

	// ---- Coordinates ----

	function toWorld(clientX: number, clientY: number) {
		const r = el!.getBoundingClientRect();
		return { x: (clientX - r.left - vp.x) / vp.k, y: (clientY - r.top - vp.y) / vp.k };
	}
	function toScreen(clientX: number, clientY: number) {
		const r = el!.getBoundingClientRect();
		return { x: clientX - r.left, y: clientY - r.top };
	}

	/** Zoom by a factor, keeping a point of the canvas (screen coordinates) in place. */
	function zoomAt(factor: number, sx?: number, sy?: number) {
		const r = el?.getBoundingClientRect();
		const cx = sx ?? (r ? r.width / 2 : 0);
		const cy = sy ?? (r ? r.height / 2 : 0);
		const k = Math.min(2, Math.max(0.3, vp.k * factor));
		editor.viewport = { x: cx - ((cx - vp.x) * k) / vp.k, y: cy - ((cy - vp.y) * k) / vp.k, k };
	}

	/** Fit everything into view. */
	export function fit() {
		const b = bounds(catalog, spec);
		const r = el?.getBoundingClientRect();
		if (!b || !r || !r.width) {
			editor.viewport = { x: 40, y: 40, k: 1 };
			return;
		}
		const pad = 32;
		const k = Math.min(
			1.1,
			Math.max(0.35, Math.min((r.width - pad * 2) / b.w, (r.height - pad * 2) / b.h))
		);
		editor.viewport = {
			x: (r.width - b.w * k) / 2 - b.x * k,
			y: (r.height - b.h * k) / 2 - b.y * k,
			k
		};
	}

	/** The centre of the view, in world coordinates (where clicked palette items go). */
	export function centre(): { x: number; y: number } {
		const r = el?.getBoundingClientRect();
		const n = spec.nodes.length + spec.triggers.length;
		const jitter = (n % 5) * 24;
		return r
			? { x: (r.width / 2 - vp.x) / vp.k + jitter, y: (r.height / 2 - vp.y) / vp.k + jitter }
			: { x: 200, y: 200 };
	}

	function wheel(node: HTMLElement) {
		const onWheel = (e: WheelEvent) => {
			e.preventDefault();
			if (e.ctrlKey || e.metaKey) {
				const s = toScreen(e.clientX, e.clientY);
				zoomAt(Math.exp(-e.deltaY * 0.0025), s.x, s.y);
			} else {
				editor.viewport = { ...vp, x: vp.x - e.deltaX, y: vp.y - e.deltaY };
			}
		};
		node.addEventListener('wheel', onWheel, { passive: false });
		return () => node.removeEventListener('wheel', onWheel);
	}

	// ---- Dragging ----

	type Connect = {
		kind: 'connect';
		from: { node: string; port: string };
		type: string | null;
		cursor: { x: number; y: number };
		start: { x: number; y: number };
		hover: { node?: string; port?: string; dock?: boolean } | null;
		inputs: Map<string, Check>;
		binds: Map<string, BindOption[]>;
	};
	type Drag =
		| { kind: 'pan'; sx: number; sy: number; x0: number; y0: number }
		| {
				kind: 'node' | 'trigger';
				id: string;
				sx: number;
				sy: number;
				x0: number;
				y0: number;
				moved: boolean;
		  }
		| Connect;
	let drag = $state<Drag | null>(null);

	type Menu =
		| {
				kind: 'connect';
				at: { x: number; y: number };
				from: { node: string; port: string };
				node: string;
				inputs: { port: string; check: Check }[];
				binds: BindOption[];
				after: boolean;
		  }
		| {
				kind: 'add';
				at: { x: number; y: number };
				world: { x: number; y: number };
				from?: { node: string; port: string; type: string };
		  };
	let menu = $state<Menu | null>(null);
	let menuQuery = $state('');
	let flash = $state<{ text: string; at: { x: number; y: number } } | null>(null);
	let flashTimer: ReturnType<typeof setTimeout> | undefined;

	function say(text: string, clientX: number, clientY: number) {
		flash = { text, at: toScreen(clientX, clientY) };
		clearTimeout(flashTimer);
		flashTimer = setTimeout(() => (flash = null), 2600);
	}

	function onWindowMove(e: PointerEvent) {
		const d = drag;
		if (!d) return;
		if (d.kind === 'pan') {
			editor.viewport = { ...vp, x: d.x0 + e.clientX - d.sx, y: d.y0 + e.clientY - d.sy };
		} else if (d.kind === 'node' || d.kind === 'trigger') {
			const dx = (e.clientX - d.sx) / vp.k;
			const dy = (e.clientY - d.sy) / vp.k;
			if (!d.moved && Math.hypot(dx, dy) * vp.k < 4) return;
			if (!d.moved) {
				editor.checkpoint();
				d.moved = true;
			}
			if (d.kind === 'node') editor.moveNode(d.id, snap(d.x0 + dx), snap(d.y0 + dy));
			else editor.moveTrigger(d.id, snap(d.x0 + dx), snap(d.y0 + dy));
		} else if (d.kind === 'connect') {
			d.cursor = toWorld(e.clientX, e.clientY);
			d.hover = targetAt(e.clientX, e.clientY);
		}
	}

	function targetAt(clientX: number, clientY: number): Connect['hover'] {
		const hit = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-node]');
		if (!hit || !el?.contains(hit)) return null;
		return {
			node: hit.dataset.node,
			port: hit.dataset.dir === 'in' ? hit.dataset.port : undefined,
			dock: hit.dataset.dock !== undefined
		};
	}

	function onWindowUp(e: PointerEvent) {
		const d = drag;
		drag = null;
		window.removeEventListener('pointermove', onWindowMove);
		window.removeEventListener('pointerup', onWindowUp);
		if (d?.kind !== 'connect') return;
		const moved = Math.hypot(d.cursor.x - d.start.x, d.cursor.y - d.start.y) * vp.k > 6;
		if (!moved) return;
		const hover = targetAt(e.clientX, e.clientY);
		const at = toScreen(e.clientX, e.clientY);
		if (!hover?.node) {
			if (d.type)
				menu = {
					kind: 'add',
					at,
					world: toWorld(e.clientX, e.clientY),
					from: { ...d.from, type: d.type }
				};
			menuQuery = '';
			return;
		}
		const node = hover.node;
		if (node === d.from.node) return;
		if (hover.port) {
			const check = d.inputs.get(`${node}.${hover.port}`) ?? { ok: false, reason: 'Not an input' };
			if (check.ok) editor.connectData(d.from, { node, port: hover.port });
			else say(check.reason, e.clientX, e.clientY);
			return;
		}
		const target = editor.node(node);
		const op = target ? catalog.op(target.operator) : undefined;
		const inputs = (op?.inputs ?? []).map((p) => ({
			port: p.name,
			check: d.inputs.get(`${node}.${p.name}`) ?? { ok: false, reason: '' }
		}));
		const binds = d.binds.get(node) ?? [];
		const okInputs = inputs.filter((i) => i.check.ok);
		const after = !wouldCycle(spec, d.from.node, node);
		// Onto the top of a task with one bindable parameter, or onto a node with one fitting input:
		// connect at once. Otherwise, ask.
		if (hover.dock && binds.length === 1 && binds[0].shapes.length === 1) {
			editor.connectBinding(d.from, node, binds[0].param, binds[0].shapes[0]);
		} else if (!hover.dock && okInputs.length === 1 && !binds.length) {
			editor.connectData(d.from, { node, port: okInputs[0].port });
		} else if (!okInputs.length && !binds.length && !after) {
			say('Nothing of this node can take this output', e.clientX, e.clientY);
		} else {
			menu = { kind: 'connect', at, from: d.from, node, inputs, binds, after };
		}
	}

	function listen() {
		window.addEventListener('pointermove', onWindowMove);
		window.addEventListener('pointerup', onWindowUp);
	}

	function backgroundDown(e: PointerEvent) {
		if (e.button !== 0 && e.button !== 1) return;
		menu = null;
		el?.focus({ preventScroll: true });
		editor.selection = null;
		drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, x0: vp.x, y0: vp.y };
		listen();
	}

	function nodeDown(e: PointerEvent, node: NodeSpec) {
		if (e.button !== 0) return;
		e.stopPropagation();
		menu = null;
		el?.focus({ preventScroll: true });
		editor.selection = { kind: 'node', id: node.id };
		if (readonly) return;
		drag = {
			kind: 'node',
			id: node.id,
			sx: e.clientX,
			sy: e.clientY,
			x0: node.ui?.x ?? 0,
			y0: node.ui?.y ?? 0,
			moved: false
		};
		listen();
	}

	function triggerDown(e: PointerEvent, id: string) {
		if (e.button !== 0) return;
		e.stopPropagation();
		menu = null;
		el?.focus({ preventScroll: true });
		editor.selection = { kind: 'trigger', id };
		if (readonly) return;
		const p = spec.ui?.triggers?.[id] ?? { x: 0, y: 0 };
		drag = { kind: 'trigger', id, sx: e.clientX, sy: e.clientY, x0: p.x, y0: p.y, moved: false };
		listen();
	}

	function portDown(e: PointerEvent, node: NodeSpec, port: string) {
		if (e.button !== 0) return;
		e.stopPropagation();
		menu = null;
		if (readonly) {
			editor.selection = { kind: 'node', id: node.id };
			return;
		}
		const from = { node: node.id, port };
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built afresh on each run, never mutated after
		const inputs = new Map<string, Check>();
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built afresh on each run, never mutated after
		const binds = new Map<string, BindOption[]>();
		for (const n of spec.nodes) {
			if (n.id === node.id) continue;
			for (const p of catalog.op(n.operator)?.inputs ?? [])
				inputs.set(
					`${n.id}.${p.name}`,
					canConnect(catalog, spec, from, { node: n.id, port: p.name })
				);
			const b = bindOptions(catalog, spec, from, n.id);
			if (b.length) binds.set(n.id, b);
		}
		const start = toWorld(e.clientX, e.clientY);
		drag = {
			kind: 'connect',
			from,
			type: outputType(catalog, spec, node.id, port),
			cursor: start,
			start,
			hover: null,
			inputs,
			binds
		};
		listen();
	}

	function dblclick(e: MouseEvent) {
		if (readonly) return;
		if ((e.target as HTMLElement).closest('[data-node],[data-trigger],.menu,.controls')) return;
		menu = {
			kind: 'add',
			at: toScreen(e.clientX, e.clientY),
			world: toWorld(e.clientX, e.clientY)
		};
		menuQuery = '';
	}

	// ---- Palette drops ----

	function dragover(e: DragEvent) {
		if (readonly || !e.dataTransfer?.types.includes(DRAG_TYPE)) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = 'copy';
	}

	function drop(e: DragEvent) {
		const data = e.dataTransfer?.getData(DRAG_TYPE);
		if (readonly || !data) return;
		e.preventDefault();
		const at = toWorld(e.clientX, e.clientY);
		const [kind, id] = data.split(':', 2);
		if (kind === 'trigger') editor.addTrigger(id as TriggerType, at);
		else addOperator(id, at);
		el?.focus({ preventScroll: true });
	}

	function addOperator(operator: string, at: { x: number; y: number }): string {
		return onaddoperator ? onaddoperator(operator, at) : editor.addNode(operator, at);
	}

	// ---- Menus ----

	function chooseBind(m: Extract<Menu, { kind: 'connect' }>, param: string, shape: BindShape) {
		editor.connectBinding(m.from, m.node, param, shape);
		menu = null;
	}

	const addChoices = $derived.by(() => {
		if (menu?.kind !== 'add') return [];
		const q = menuQuery.trim().toLowerCase();
		const from = menu.from;
		return catalog.operators.filter(
			(o) =>
				(!from || o.inputs.some((p) => p.types.includes(from.type))) &&
				(!q || o.title.toLowerCase().includes(q) || o.id.includes(q))
		);
	});

	function chooseAdd(m: Extract<Menu, { kind: 'add' }>, op: Operator) {
		const { w, h } = sizeOf(op);
		// Put the new node so that its first input sits where the connection was dropped.
		const centre = m.from ? { x: m.world.x + w / 2, y: m.world.y } : m.world;
		void h;
		const id = addOperator(op.id, centre);
		if (m.from) {
			const port = op.inputs.find((p) => p.types.includes(m.from!.type));
			if (port)
				editor.connectData({ node: m.from.node, port: m.from.port }, { node: id, port: port.name });
			editor.selection = { kind: 'node', id };
		}
		menu = null;
	}

	function chooseTrigger(m: Extract<Menu, { kind: 'add' }>, type: TriggerType) {
		editor.addTrigger(type, m.world);
		menu = null;
	}

	// ---- What is drawn ----

	const edges = $derived(
		spec.edges.map((edge, index) => {
			const kind = edgeKind(edge);
			const src = parseEndpoint(edge.from);
			const type =
				kind === 'after'
					? 'after'
					: src.port
						? (outputType(catalog, spec, src.node, src.port) ?? 'passthrough')
						: 'after';
			return {
				edge,
				index,
				kind,
				type,
				g: edgeGeometry(catalog, spec, edge),
				param: parseEndpoint(edge.to).param
			};
		})
	);

	/**
	 * Where each binding's tag goes: stacked just above the parameter dock of its target, so that
	 * it names the parameter where it enters and never lies over another node.
	 */
	let menuHeight = $state(260);

	const tagAt = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built afresh on each run, never mutated after
		const out = new Map<number, { x: number; y: number }>();
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- built afresh on each run, never mutated after
		const seen = new Map<string, number>();
		for (const e of edges) {
			if (!e.g || e.kind !== 'binding' || !e.param) continue;
			const target = parseEndpoint(e.edge.to).node;
			const k = seen.get(target) ?? 0;
			seen.set(target, k + 1);
			out.set(e.index, { x: e.g.to.x, y: e.g.to.y - 22 - k * 24 });
		}
		return out;
	});

	/** Dotted associations from each trigger to the sources it concerns. */
	const associations = $derived.by(() => {
		const out: { key: string; path: string }[] = [];
		const sources = spec.nodes.filter((n) => n.operator === 'source.log');
		for (const t of spec.triggers) {
			const p = spec.ui?.triggers?.[t.id];
			if (!p) continue;
			const targets =
				t.type === 'data'
					? sources.filter(
							(s) =>
								s.params.log_name === t.log_name &&
								(s.params.storage_namespace ?? 'siesta') === (t.storage_namespace ?? 'siesta')
						)
					: sources;
			for (const s of targets) {
				const b = boxOf(s, catalog.op(s.operator));
				const a = { x: p.x + TRIGGER_SIZE, y: p.y + TRIGGER_SIZE / 2 };
				const z = { x: b.x, y: b.y + b.h / 2 };
				const dx = Math.max(30, (z.x - a.x) / 2);
				out.push({
					key: `${t.id}>${s.id}`,
					path: `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${z.x - dx} ${z.y}, ${z.x} ${z.y}`
				});
			}
		}
		return out;
	});

	const tempPath = $derived.by(() => {
		if (drag?.kind !== 'connect') return null;
		const n = editor.node(drag.from.node);
		if (!n) return null;
		const op = catalog.op(n.operator);
		const b = boxOf(n, op);
		const a = outputAnchor(op, drag.from.port);
		const from = { x: b.x + a.x, y: b.y + a.y };
		const to = drag.cursor;
		const dx = Math.max(40, Math.abs(to.x - from.x) / 2);
		return `M ${from.x} ${from.y} C ${from.x + dx} ${from.y}, ${to.x - dx} ${to.y}, ${to.x} ${to.y}`;
	});

	const nodeRun = (id: string): NodeRunState | undefined => run?.nodes?.[id];
	const RUN_ICON: Record<string, string> = {
		running: syncOutline,
		completed: checkmarkCircle,
		failed: closeCircle,
		skipped: removeOutline,
		cancelled: banOutline
	};

	const issuesOf = (id: string) => editor.issues.nodes.get(id);
	const issueText = (id: string) => {
		const i = issuesOf(id);
		return i ? [...i.errors, ...i.warnings].map((x) => x.message).join('\n') : '';
	};

	const selectedNode = $derived(editor.selection?.kind === 'node' ? editor.selection.id : null);
	const selectedEdge = $derived(editor.selection?.kind === 'edge' ? editor.selection.index : null);
	const selectedTrigger = $derived(
		editor.selection?.kind === 'trigger' ? editor.selection.id : null
	);

	function portState(nodeId: string, port: string): 'ok' | 'no' | null {
		if (drag?.kind !== 'connect') return null;
		const c = drag.inputs.get(`${nodeId}.${port}`);
		return c ? (c.ok ? 'ok' : 'no') : null;
	}
	const dockState = (nodeId: string) =>
		drag?.kind === 'connect' ? (drag.binds.has(nodeId) ? 'ok' : null) : null;
	const hovering = (nodeId: string, port?: string, dock?: boolean) =>
		drag?.kind === 'connect' &&
		drag.hover?.node === nodeId &&
		(port ? drag.hover.port === port : dock ? drag.hover.dock : true);

	const hoveringBody = (nodeId: string) =>
		drag?.kind === 'connect' && drag.hover?.node === nodeId && !drag.hover.port && !drag.hover.dock;

	const tagText = (e: { param?: string; edge: { bind?: { as?: string } | null } }) =>
		`${e.param}${e.edge.bind?.as ? ` · ${e.edge.bind.as}` : ''}`;

	const label = (n: NodeSpec) => n.label || n.id;
	const sourceLog = (n: NodeSpec) => toText(n.params.log_name) || 'no log';
</script>

<div
	class={[
		'canvas',
		{ panning: drag?.kind === 'pan', connecting: drag?.kind === 'connect', readonly }
	]}
	bind:this={el}
	tabindex="-1"
	role="application"
	aria-label="Pipeline canvas"
	onpointerdown={backgroundDown}
	ondblclick={dblclick}
	ondragover={dragover}
	ondrop={drop}
	{@attach wheel}
	style:--grid-size="{20 * vp.k}px"
	style:--grid-x="{vp.x}px"
	style:--grid-y="{vp.y}px"
>
	<div class="world" style:transform="translate({vp.x}px, {vp.y}px) scale({vp.k})">
		<svg class="edges" width="1" height="1" aria-hidden="true">
			<defs>
				<marker
					id="pl-arrow"
					viewBox="0 0 10 10"
					refX="9"
					refY="5"
					markerWidth="7"
					markerHeight="7"
					orient="auto-start-reverse"
				>
					<path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
				</marker>
				<marker
					id="pl-open"
					viewBox="0 0 10 10"
					refX="9"
					refY="5"
					markerWidth="8"
					markerHeight="8"
					orient="auto-start-reverse"
				>
					<path d="M 1 1 L 9 5 L 1 9" fill="none" stroke="context-stroke" stroke-width="1.6" />
				</marker>
				<marker id="pl-dot" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6">
					<circle
						cx="5"
						cy="5"
						r="3.5"
						fill="var(--s-surface)"
						stroke="context-stroke"
						stroke-width="1.6"
					/>
				</marker>
			</defs>

			{#each associations as a (a.key)}
				<path class="association" d={a.path} marker-end="url(#pl-open)" />
			{/each}

			{#each edges as e (e.index)}
				{#if e.g}
					{const issues = $derived(editor.issues.edges.get(e.index))}
					<g
						class={[
							'edge',
							`k-${e.kind}`,
							`t-${e.type}`,
							{
								selected: selectedEdge === e.index,
								error: issues?.errors.length,
								warn: issues?.warnings.length
							}
						]}
					>
						<path
							class="hit"
							d={e.g.path}
							role="button"
							tabindex="-1"
							aria-label="Edge {e.edge.from} to {e.edge.to}"
							onpointerdown={(ev) => {
								ev.stopPropagation();
								menu = null;
								editor.selection = { kind: 'edge', index: e.index };
							}}
						>
							<title>
								{[...(issues?.errors ?? []), ...(issues?.warnings ?? [])]
									.map((i) => i.message)
									.join('\n') || `${e.edge.from} → ${e.edge.to}`}
							</title>
						</path>
						<path
							class="line"
							d={e.g.path}
							marker-start={e.kind === 'after' ? 'url(#pl-dot)' : undefined}
							marker-end={e.kind === 'data' ? 'url(#pl-arrow)' : 'url(#pl-open)'}
						/>
					</g>
				{/if}
			{/each}

			{#if tempPath && drag?.kind === 'connect'}
				<path class={['temp', `t-${drag.type ?? 'passthrough'}`]} d={tempPath} />
			{/if}
		</svg>

		{#each spec.triggers as t (t.id)}
			{const p = $derived(spec.ui?.triggers?.[t.id])}
			{const issues = $derived(editor.issues.triggers.get(t.id))}
			{#if p}
				<div
					class={['trigger', { selected: selectedTrigger === t.id, error: issues?.errors.length }]}
					style:left="{p.x}px"
					style:top="{p.y}px"
					data-trigger={t.id}
					role="button"
					tabindex="-1"
					aria-label="Trigger {t.id}"
					onpointerdown={(e) => triggerDown(e, t.id)}
					title={issues
						? [...issues.errors, ...issues.warnings].map((i) => i.message).join('\n')
						: TRIGGERS[t.type].about}
				>
					<div class="event">
						<ion-icon icon={TRIGGERS[t.type].icon} aria-hidden="true"></ion-icon>
					</div>
					<div class="under">
						<b>{t.id}</b>
						<span>{describeTrigger(t)}</span>
					</div>
				</div>
			{/if}
		{/each}

		{#each spec.nodes as node (node.id)}
			{const op = $derived(catalog.op(node.operator))}
			{const shape = $derived(shapeOf(op?.category))}
			{const size = $derived(sizeOf(op))}
			{const issues = $derived(issuesOf(node.id))}
			{const r = $derived(nodeRun(node.id))}
			<div
				class={[
					'node',
					`s-${shape}`,
					`c-${op?.category ?? 'unknown'}`,
					r && `run-${r.state}`,
					{
						selected: selectedNode === node.id,
						error: issues?.errors.length,
						warn: !issues?.errors.length && issues?.warnings.length,
						target: hoveringBody(node.id)
					}
				]}
				style:left="{node.ui?.x ?? 0}px"
				style:top="{node.ui?.y ?? 0}px"
				style:width="{size.w}px"
				style:height="{size.h}px"
				data-node={node.id}
				role="button"
				tabindex="-1"
				aria-label="{op?.title ?? node.operator} {node.id}"
				onpointerdown={(e) => nodeDown(e, node)}
			>
				{#if shape === 'task'}
					<div class="body">
						<div class="head">
							<ion-icon icon={operatorIcon(node.operator, op?.category)} aria-hidden="true"
							></ion-icon>
							<span class="title">{op?.title ?? node.operator}</span>
						</div>
						<div class="name">{label(node)}</div>
					</div>
				{:else if shape === 'store'}
					<svg class="shape" viewBox="0 0 {size.w} {size.h}" aria-hidden="true">
						<path
							d="M 1.5 12 C 1.5 3, {size.w - 1.5} 3, {size.w - 1.5} 12 L {size.w - 1.5} {size.h -
								12} C {size.w - 1.5} {size.h - 3}, 1.5 {size.h - 3}, 1.5 {size.h - 12} Z"
						/>
						<path class="rim" d="M 1.5 12 C 1.5 21, {size.w - 1.5} 21, {size.w - 1.5} 12" />
					</svg>
					<div class="store-text">
						<b>{sourceLog(node)}</b>
						<span>{label(node)}</span>
					</div>
				{:else if shape === 'gateway'}
					<svg class="shape" viewBox="0 0 {size.w} {size.h}" aria-hidden="true">
						<path
							d="M {size.w / 2} 2 L {size.w - 2} {size.h / 2} L {size.w / 2} {size.h -
								2} L 2 {size.h / 2} Z"
						/>
					</svg>
					<ion-icon
						class="glyph"
						icon={operatorIcon(node.operator, op?.category)}
						aria-hidden="true"
					></ion-icon>
					<div class="under"><b>{label(node)}</b><span>{op?.title ?? node.operator}</span></div>
				{:else}
					<div class="circle">
						<ion-icon
							class="glyph"
							icon={operatorIcon(node.operator, op?.category)}
							aria-hidden="true"
						></ion-icon>
					</div>
					<div class="under"><b>{label(node)}</b><span>{op?.title ?? node.operator}</span></div>
				{/if}

				{#each op?.inputs ?? [] as p (p.name)}
					{const a = $derived(inputAnchor(op, p.name))}
					<div
						class={[
							'port',
							'in',
							`t-${p.types[0]}`,
							portState(node.id, p.name),
							{ hover: hovering(node.id, p.name), optional: !p.required }
						]}
						style:left="{a.x}px"
						style:top="{a.y}px"
						data-node={node.id}
						data-port={p.name}
						data-dir="in"
						title="{p.name} ← {p.types.join(' | ')}{p.multiple ? ' (several)' : ''}{p.required
							? ''
							: ' (optional)'}"
					></div>
					{#if shape === 'task' && (op?.inputs.length ?? 0) > 1}
						<span class="plabel in" style:top="{a.y}px">{p.name}</span>
					{/if}
				{/each}
				{#each op?.outputs ?? [] as p (p.name)}
					{const a = $derived(outputAnchor(op, p.name))}
					<div
						class={[
							'port',
							'out',
							`t-${p.types[0] === 'passthrough' ? (outputType(catalog, spec, node.id, p.name) ?? 'passthrough') : p.types[0]}`,
							`at-${shape === 'gateway' ? p.name : 'side'}`
						]}
						style:left="{a.x}px"
						style:top="{a.y}px"
						data-node={node.id}
						data-port={p.name}
						data-dir="out"
						title="{p.name} → {p.types[0] === 'passthrough'
							? `same as input (${outputType(catalog, spec, node.id, p.name) ?? 'unknown'})`
							: p.types[0]}. Drag to connect."
						role="button"
						tabindex="-1"
						aria-label="Output {p.name}"
						onpointerdown={(e) => portDown(e, node, p.name)}
					></div>
					{#if (shape === 'task' && (op?.outputs.length ?? 0) > 1) || shape === 'gateway'}
						<span
							class={['plabel', 'out', `at-${shape === 'gateway' ? p.name : 'side'}`]}
							style:top="{a.y}px"
							style:left="{a.x}px"
						>
							{p.name}
						</span>
					{/if}
				{/each}
				{#if shape === 'task' && Object.keys(op?.bindable ?? {}).length}
					{const d = $derived(paramDock(op))}
					<div
						class={['dock', dockState(node.id), { hover: hovering(node.id, undefined, true) }]}
						style:left="{d.x}px"
						data-node={node.id}
						data-dock=""
						title="Parameters that a result can set: {Object.keys(op?.bindable ?? {}).join(', ')}"
					>
						<ion-icon icon={gitNetworkOutline} aria-hidden="true"></ion-icon>
					</div>
				{/if}

				{#if issues && (issues.errors.length || issues.warnings.length)}
					<span class={['badge-issue', { warn: !issues.errors.length }]} title={issueText(node.id)}>
						<ion-icon icon={issues.errors.length ? alertCircle : warning} aria-hidden="true"
						></ion-icon>
						{issues.errors.length || issues.warnings.length}
					</span>
				{/if}
				{#if r && RUN_ICON[r.state]}
					<span class={['badge-run', `st-${r.state}`]} title={r.error ?? r.reason ?? r.state}>
						<ion-icon icon={RUN_ICON[r.state]} aria-hidden="true"></ion-icon>
						{#if r.duration !== null && r.duration !== undefined}{r.duration < 10
								? r.duration.toFixed(1)
								: Math.round(r.duration)}s{/if}
					</span>
				{/if}
			</div>
		{/each}

		<svg class="edges overlay" width="1" height="1" aria-hidden="true">
			{#each edges as e (e.index)}
				{#if e.g && e.kind === 'binding' && e.param}
					<g
						class={[
							'edge',
							`t-${e.type}`,
							{
								selected: selectedEdge === e.index,
								error: editor.issues.edges.get(e.index)?.errors.length
							}
						]}
					>
						<g
							class="tag"
							transform="translate({tagAt.get(e.index)?.x ?? e.g.mid.x}, {tagAt.get(e.index)?.y ??
								e.g.mid.y})"
							onpointerdown={(ev) => {
								ev.stopPropagation();
								menu = null;
								editor.selection = { kind: 'edge', index: e.index };
							}}
							role="button"
							tabindex="-1"
						>
							<rect
								x={-(tagText(e).length * 3.3 + 10)}
								y="-10"
								width={tagText(e).length * 6.6 + 20}
								height="20"
								rx="10"
							/>
							<text y="4" text-anchor="middle">{tagText(e)}</text>
						</g>
					</g>
				{/if}
			{/each}
		</svg>
	</div>

	{#if !spec.nodes.length && !readonly}
		<div class="empty-hint">
			<ion-icon icon={gitNetworkOutline} aria-hidden="true"></ion-icon>
			<h3>Build a pipeline</h3>
			<p>
				Drag steps from the palette, or double-click the canvas. Start with a log source, then drag
				from its output to add what reads it.
			</p>
			{#if onaddsource}
				<ion-button size="small" onclick={onaddsource}>
					<ion-icon slot="start" icon={addOutline}></ion-icon>Add a log source
				</ion-button>
			{/if}
		</div>
	{/if}

	{#if menu}
		{const m = $derived(menu)}
		<div
			class="menu"
			bind:offsetHeight={menuHeight}
			style:left="{Math.max(8, Math.min(m.at.x, (el?.clientWidth ?? 9999) - 290))}px"
			style:top="{Math.max(8, Math.min(m.at.y, (el?.clientHeight ?? 9999) - menuHeight - 8))}px"
			role="menu"
			tabindex="-1"
			onpointerdown={(e) => e.stopPropagation()}
		>
			{#if m.kind === 'connect'}
				<div class="menu-head">
					Connect <code>{m.from.node}.{m.from.port}</code> to <code>{m.node}</code>
				</div>
				{#each m.inputs as i (i.port)}
					<button
						type="button"
						role="menuitem"
						disabled={!i.check.ok}
						title={i.check.ok ? '' : i.check.reason}
						onclick={() => {
							editor.connectData(m.from, { node: m.node, port: i.port });
							menu = null;
						}}
					>
						<span class="mi-kind data">input</span><b>{i.port}</b>
						{#if i.check.ok && i.check.replaces !== undefined}<span class="faint">
								replaces its edge
							</span>{/if}
						{#if !i.check.ok}<span class="faint">{i.check.reason}</span>{/if}
					</button>
				{/each}
				{#each m.binds as b (b.param)}
					{#each b.shapes as shape (shape)}
						<button type="button" role="menuitem" onclick={() => chooseBind(m, b.param, shape)}>
							<span class="mi-kind bind">param</span><b>{b.param}</b><span class="faint">
								as {shape}{b.existing !== undefined ? ' · replaces' : ''}
							</span>
						</button>
					{/each}
				{/each}
				{#if m.after}
					<button
						type="button"
						role="menuitem"
						onclick={() => {
							const c = editor.connectAfter(m.from.node, m.node);
							menu = null;
							if (!c.ok) say(c.reason, 0, 0);
						}}
					>
						<span class="mi-kind after">order</span>Run after <b>{m.from.node}</b><span
							class="faint"
						>
							no data
						</span>
					</button>
				{/if}
			{:else}
				<div class="menu-head">
					{m.from ? `Append a step that takes ${m.from.type}` : 'Add a step'}
				</div>
				<label class="menu-search">
					<ion-icon icon={searchOutline} aria-hidden="true"></ion-icon>
					<input
						placeholder="Search"
						bind:value={menuQuery}
						{@attach (n: HTMLInputElement) => n.focus()}
						onkeydown={(e) => {
							if (e.key === 'Enter' && addChoices[0]) chooseAdd(m, addChoices[0]);
							if (e.key === 'Escape') menu = null;
						}}
					/>
				</label>
				<div class="menu-list">
					{#each CATEGORY_ORDER as cat (cat)}
						{const ops = $derived(addChoices.filter((o) => o.category === cat))}
						{#if ops.length}
							<div class="menu-group">{CATEGORIES[cat].label}</div>
							{#each ops as o (o.id)}
								<button
									type="button"
									role="menuitem"
									class={`c-${cat}`}
									onclick={() => chooseAdd(m, o)}
								>
									<ion-icon icon={operatorIcon(o.id, o.category)} aria-hidden="true"
									></ion-icon>{o.title}
								</button>
							{/each}
						{/if}
					{/each}
					{#if !m.from && !menuQuery}
						<div class="menu-group">Triggers</div>
						{#each Object.entries(TRIGGERS) as [type, t] (type)}
							<button
								type="button"
								role="menuitem"
								class="c-trigger"
								onclick={() => chooseTrigger(m, type as TriggerType)}
							>
								<ion-icon icon={t.icon} aria-hidden="true"></ion-icon>{t.label}
							</button>
						{/each}
					{/if}
					{#if !addChoices.length}<div class="faint none">Nothing matches.</div>{/if}
				</div>
			{/if}
		</div>
	{/if}

	{#if flash}
		<div
			class="flash"
			style:left="{flash.at.x || 24}px"
			style:top="{flash.at.y || 24}px"
			role="status"
		>
			{flash.text}
		</div>
	{/if}

	<div
		class="controls"
		onpointerdown={(e) => e.stopPropagation()}
		role="toolbar"
		tabindex="-1"
		aria-label="View"
	>
		<button type="button" title="Zoom in" aria-label="Zoom in" onclick={() => zoomAt(1.2)}>
			<ion-icon icon={addOutline}></ion-icon>
		</button>
		<span class="zoom">{Math.round(vp.k * 100)}%</span>
		<button type="button" title="Zoom out" aria-label="Zoom out" onclick={() => zoomAt(1 / 1.2)}>
			<ion-icon icon={removeOutline}></ion-icon>
		</button>
		<button type="button" title="Fit to view (F)" aria-label="Fit to view" onclick={fit}>
			<ion-icon icon={contractOutline}></ion-icon>
		</button>
	</div>

	{#if drag?.kind === 'connect'}
		<div class="legend-hint">
			Drop on an input <span class="ok-dot"></span>, on the top of a task to bind a parameter, or on
			empty space to append a step
		</div>
	{/if}
</div>

<style>
	.canvas {
		/* Categories (BPMN-ish: tasks in colour, gateways amber, end events dark) */
		--c-source: #0f8f80;
		--c-query: #257de0;
		--c-mining: #4b4fb0;
		--c-analyser: #8a4fd0;
		--c-condition: #b87400;
		--c-sink: #3a4058;
		--c-trigger: #0a8a1f;
		/* Port types */
		--t-log: #12a594;
		--t-table: #257de0;
		--t-traces: #8a4fd0;
		--t-json: #c27c0e;
		--t-constraints: #4b4fb0;
		--t-model: #d6458a;
		--t-alerts: #c9302f;
		--t-passthrough: #8a8fa3;
		--t-after: #8a8fa3;

		position: relative;
		overflow: hidden;
		height: 100%;
		background-color: var(--s-surface-sunken);
		background-image: radial-gradient(circle, var(--grid-dot) 1px, transparent 1.2px);
		background-size: var(--grid-size) var(--grid-size);
		background-position: var(--grid-x) var(--grid-y);
		--grid-dot: rgba(27, 31, 51, 0.16);
		user-select: none;
		touch-action: none;
		cursor: default;
		outline: none;
	}
	:global(.ion-palette-dark) .canvas {
		--c-source: #2cc2ad;
		--c-query: #4f9cf0;
		--c-mining: #8b8ff0;
		--c-analyser: #b384f0;
		--c-condition: #f0b030;
		--c-sink: #c4c8d6;
		--c-trigger: #4cc95a;
		--t-log: #2cc2ad;
		--t-table: #4f9cf0;
		--t-traces: #b384f0;
		--t-json: #f0b030;
		--t-constraints: #8b8ff0;
		--t-model: #f06aa8;
		--t-alerts: #f06465;
		--grid-dot: rgba(230, 232, 242, 0.12);
	}
	.canvas.panning {
		cursor: grabbing;
	}
	.world {
		position: absolute;
		left: 0;
		top: 0;
		transform-origin: 0 0;
	}
	.edges {
		position: absolute;
		left: 0;
		top: 0;
		overflow: visible;
		pointer-events: none;
	}

	/* ---- Edges ---- */
	.edge {
		--c: var(--t-passthrough);
	}
	.edge.t-log {
		--c: var(--t-log);
	}
	.edge.t-table {
		--c: var(--t-table);
	}
	.edge.t-traces {
		--c: var(--t-traces);
	}
	.edge.t-json {
		--c: var(--t-json);
	}
	.edge.t-constraints {
		--c: var(--t-constraints);
	}
	.edge.t-model {
		--c: var(--t-model);
	}
	.edge.t-alerts {
		--c: var(--t-alerts);
	}
	.edge .line {
		fill: none;
		stroke: var(--c);
		stroke-width: 2;
		opacity: 0.8;
	}
	.edge.k-binding .line {
		stroke-dasharray: 7 5;
	}
	.edge.k-after .line {
		stroke: var(--t-after);
		stroke-dasharray: 2 5;
		stroke-linecap: round;
		stroke-width: 2;
	}
	.edge .hit {
		fill: none;
		stroke: transparent;
		stroke-width: 14;
		pointer-events: stroke;
		cursor: pointer;
	}
	.edge:hover .line {
		opacity: 1;
		stroke-width: 2.6;
	}
	.edge.selected .line {
		opacity: 1;
		stroke-width: 3;
		filter: drop-shadow(0 0 4px rgba(var(--ion-color-primary-rgb), 0.55));
	}
	.edge.error .line {
		stroke: var(--ion-color-danger);
		opacity: 1;
	}
	.edge .tag {
		pointer-events: all;
		cursor: pointer;
	}
	.edge .tag rect {
		fill: var(--s-surface);
		stroke: var(--c);
		stroke-width: 1.2;
	}
	.edge.selected .tag rect {
		stroke-width: 2;
	}
	.edge .tag text {
		font-size: 11px;
		font-family: var(--s-font-mono);
		fill: var(--s-text);
	}
	.association {
		fill: none;
		stroke: var(--c-trigger);
		stroke-width: 1.4;
		stroke-dasharray: 1 5;
		stroke-linecap: round;
		opacity: 0.8;
	}
	.temp {
		fill: none;
		stroke: var(--t-passthrough);
		stroke-width: 2;
		stroke-dasharray: 6 4;
	}
	.temp.t-log {
		stroke: var(--t-log);
	}
	.temp.t-table {
		stroke: var(--t-table);
	}
	.temp.t-traces {
		stroke: var(--t-traces);
	}
	.temp.t-json {
		stroke: var(--t-json);
	}
	.temp.t-constraints {
		stroke: var(--t-constraints);
	}
	.temp.t-model {
		stroke: var(--t-model);
	}
	.temp.t-alerts {
		stroke: var(--t-alerts);
	}

	/* ---- Nodes ---- */
	.node {
		position: absolute;
		--c: var(--s-text-3);
		cursor: grab;
		color: var(--s-text);
	}
	.readonly .node {
		cursor: pointer;
	}
	.node.c-source {
		--c: var(--c-source);
	}
	.node.c-query {
		--c: var(--c-query);
	}
	.node.c-mining {
		--c: var(--c-mining);
	}
	.node.c-analyser {
		--c: var(--c-analyser);
	}
	.node.c-condition {
		--c: var(--c-condition);
	}
	.node.c-sink {
		--c: var(--c-sink);
	}

	.s-task .body {
		position: absolute;
		inset: 0;
		border-radius: 12px;
		background: var(--s-surface);
		border: 1.5px solid color-mix(in srgb, var(--c) 45%, var(--s-border));
		box-shadow: var(--s-shadow);
		padding: 10px 14px 10px 16px;
		overflow: hidden;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 3px;
	}
	.s-task .body::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		width: 5px;
		background: var(--c);
	}
	.head {
		display: flex;
		align-items: center;
		gap: 6px;
		color: var(--c);
		font-size: 0.72rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		min-width: 0;
	}
	.head ion-icon {
		font-size: 15px;
		flex: none;
	}
	.title {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.name {
		font-size: 0.9rem;
		font-weight: 650;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.shape {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
		filter: drop-shadow(0 2px 6px rgba(27, 31, 51, 0.1));
	}
	.shape path {
		fill: var(--s-surface);
		stroke: var(--c);
		stroke-width: 2;
	}
	.shape path.rim {
		fill: none;
	}
	.s-store .store-text {
		position: absolute;
		inset: 22px 10px 8px;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-align: center;
		line-height: 1.2;
	}
	.store-text b,
	.under b {
		font-size: 0.86rem;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.store-text span,
	.under span {
		font-size: 0.72rem;
		color: var(--s-text-2);
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.s-gateway .glyph,
	.s-end .glyph {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		font-size: 24px;
		color: var(--c);
	}
	.s-end .circle {
		position: absolute;
		inset: 0;
		border-radius: 50%;
		background: var(--s-surface);
		border: 4px solid var(--c);
		box-shadow: var(--s-shadow);
	}
	.under {
		position: absolute;
		top: calc(100% + 8px);
		left: 50%;
		transform: translateX(-50%);
		width: 170px;
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		line-height: 1.2;
		pointer-events: none;
	}

	.node.selected .body,
	.node.selected.s-end .circle {
		border-color: var(--ion-color-primary);
		box-shadow:
			0 0 0 3px rgba(var(--ion-color-primary-rgb), 0.25),
			var(--s-shadow);
	}
	.node.selected .shape path:not(.rim) {
		stroke: var(--ion-color-primary);
		stroke-width: 3;
	}
	.node.selected .shape {
		filter: drop-shadow(0 0 6px rgba(var(--ion-color-primary-rgb), 0.45));
	}
	.node.error .body,
	.node.error.s-end .circle {
		border-color: var(--ion-color-danger);
	}
	.node.error .shape path:not(.rim) {
		stroke: var(--ion-color-danger);
	}
	.node.target .body,
	.node.target.s-end .circle {
		box-shadow: 0 0 0 3px rgba(var(--ion-color-success-rgb), 0.35);
	}

	/* Run states */
	.node.run-pending {
		opacity: 0.7;
	}
	.node.run-skipped,
	.node.run-cancelled {
		opacity: 0.45;
	}
	.node.run-skipped .body,
	.node.run-skipped .circle {
		border-style: dashed;
	}
	.node.run-running .body,
	.node.run-running.s-end .circle {
		animation: pulse 1.3s ease-in-out infinite;
		border-color: var(--ion-color-primary);
	}
	.node.run-running .shape {
		animation: pulse-shape 1.3s ease-in-out infinite;
	}
	.node.run-completed .body,
	.node.run-completed.s-end .circle {
		border-color: var(--ion-color-success);
	}
	.node.run-completed .shape path:not(.rim) {
		stroke: var(--ion-color-success);
	}
	.node.run-failed .body,
	.node.run-failed.s-end .circle {
		border-color: var(--ion-color-danger);
		border-width: 2px;
	}
	.node.run-failed .shape path:not(.rim) {
		stroke: var(--ion-color-danger);
	}
	@keyframes pulse {
		50% {
			box-shadow:
				0 0 0 6px rgba(var(--ion-color-primary-rgb), 0.18),
				var(--s-shadow);
		}
	}
	@keyframes pulse-shape {
		50% {
			filter: drop-shadow(0 0 8px rgba(var(--ion-color-primary-rgb), 0.7));
		}
	}

	/* ---- Ports ---- */
	.port {
		position: absolute;
		width: 12px;
		height: 12px;
		margin: -6px 0 0 -6px;
		border-radius: 50%;
		background: var(--s-surface);
		border: 2.5px solid var(--pc, var(--t-passthrough));
		z-index: 2;
		transition: transform 0.1s;
	}
	.port::before {
		content: '';
		position: absolute;
		inset: -8px;
		border-radius: 50%;
	}
	.port.out {
		background: var(--pc, var(--t-passthrough));
		cursor: crosshair;
	}
	.port.out:hover {
		transform: scale(1.35);
	}
	.port.optional {
		border-style: dashed;
	}
	.port.t-log {
		--pc: var(--t-log);
	}
	.port.t-table {
		--pc: var(--t-table);
	}
	.port.t-traces {
		--pc: var(--t-traces);
	}
	.port.t-json {
		--pc: var(--t-json);
	}
	.port.t-constraints {
		--pc: var(--t-constraints);
	}
	.port.t-model {
		--pc: var(--t-model);
	}
	.port.t-alerts {
		--pc: var(--t-alerts);
	}
	.port.t-passthrough {
		--pc: var(--t-passthrough);
	}
	.connecting .port.in.ok {
		transform: scale(1.4);
		box-shadow: 0 0 0 4px rgba(var(--ion-color-success-rgb), 0.3);
		border-color: var(--ion-color-success);
	}
	.connecting .port.in.ok.hover {
		transform: scale(1.8);
		background: var(--ion-color-success);
	}
	.connecting .port.in.no {
		opacity: 0.3;
	}
	.plabel {
		position: absolute;
		font-size: 0.64rem;
		color: var(--s-text-3);
		transform: translateY(-50%);
		pointer-events: none;
		white-space: nowrap;
		font-family: var(--s-font-mono);
	}
	.plabel.in {
		left: -8px;
		transform: translate(-100%, -125%);
	}
	.s-task .plabel.out {
		transform: translate(8px, -125%);
	}
	.s-gateway .plabel.out.at-pass {
		transform: translate(10px, -130%);
	}
	.s-gateway .plabel.out.at-alert {
		transform: translate(8px, -110%);
	}
	.s-gateway .plabel.out.at-changes {
		transform: translate(10px, -110%);
	}
	.dock {
		position: absolute;
		top: 0;
		width: 22px;
		height: 14px;
		margin: -8px 0 0 -11px;
		border-radius: 7px;
		background: var(--s-surface);
		border: 1.5px dashed color-mix(in srgb, var(--c) 60%, var(--s-border));
		display: grid;
		place-items: center;
		z-index: 2;
		color: var(--c);
	}
	.dock ion-icon {
		font-size: 10px;
	}
	.connecting .dock.ok {
		border-style: solid;
		border-color: var(--ion-color-success);
		transform: scale(1.3);
	}
	.connecting .dock.ok.hover {
		background: var(--ion-color-success);
		color: #fff;
		transform: scale(1.6);
	}

	/* ---- Badges ---- */
	.badge-issue,
	.badge-run {
		position: absolute;
		top: -9px;
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-size: 0.68rem;
		font-weight: 700;
		padding: 1px 6px 1px 4px;
		border-radius: 999px;
		z-index: 3;
		white-space: nowrap;
	}
	.badge-issue {
		right: -8px;
		background: var(--ion-color-danger);
		color: #fff;
		cursor: help;
	}
	.badge-issue.warn {
		background: var(--ion-color-warning);
	}
	.badge-run {
		left: -8px;
		background: var(--s-surface);
		border: 1px solid var(--s-border);
		color: var(--s-text-2);
	}
	.badge-run.st-completed ion-icon {
		color: var(--ion-color-success);
	}
	.badge-run.st-failed ion-icon {
		color: var(--ion-color-danger);
	}
	.badge-run.st-running ion-icon {
		color: var(--ion-color-primary);
		animation: spin 1.2s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	/* ---- Triggers (start events) ---- */
	.trigger {
		position: absolute;
		width: 48px;
		height: 48px;
		cursor: grab;
	}
	.trigger .event {
		width: 100%;
		height: 100%;
		border-radius: 50%;
		border: 2px solid var(--c-trigger);
		background: var(--s-surface);
		display: grid;
		place-items: center;
		color: var(--c-trigger);
		font-size: 22px;
		box-shadow: var(--s-shadow);
	}
	.trigger.selected .event {
		border-color: var(--ion-color-primary);
		box-shadow: 0 0 0 3px rgba(var(--ion-color-primary-rgb), 0.25);
	}
	.trigger.error .event {
		border-color: var(--ion-color-danger);
	}
	.trigger .under {
		width: 150px;
	}

	/* ---- Overlays ---- */
	.empty-hint {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		max-width: 380px;
		text-align: center;
		padding: 24px 28px;
		border-radius: var(--s-radius);
		border: 1px dashed var(--s-border);
		background: color-mix(in srgb, var(--s-surface) 85%, transparent);
		pointer-events: auto;
	}
	.empty-hint ion-icon {
		font-size: 30px;
		color: var(--ion-color-primary);
	}
	.empty-hint h3 {
		margin: 6px 0 4px;
		font-size: 1.05rem;
	}
	.empty-hint p {
		margin: 0 0 12px;
		color: var(--s-text-2);
		font-size: 0.86rem;
	}
	.controls {
		position: absolute;
		left: 14px;
		bottom: 14px;
		display: flex;
		align-items: center;
		background: var(--s-surface);
		border: 1px solid var(--s-border);
		border-radius: 10px;
		box-shadow: var(--s-shadow);
		overflow: hidden;
	}
	.controls button {
		border: none;
		background: none;
		color: var(--s-text-2);
		width: 34px;
		height: 32px;
		display: grid;
		place-items: center;
		cursor: pointer;
		font-size: 17px;
	}
	.controls button:hover {
		background: var(--s-surface-2);
		color: var(--ion-color-primary);
	}
	.zoom {
		font-size: 0.74rem;
		color: var(--s-text-2);
		min-width: 40px;
		text-align: center;
		font-variant-numeric: tabular-nums;
	}
	.legend-hint {
		position: absolute;
		left: 50%;
		bottom: 16px;
		transform: translateX(-50%);
		padding: 6px 14px;
		border-radius: 999px;
		background: var(--s-surface);
		border: 1px solid var(--s-border);
		box-shadow: var(--s-shadow);
		font-size: 0.8rem;
		color: var(--s-text-2);
		pointer-events: none;
		white-space: nowrap;
	}
	.ok-dot {
		display: inline-block;
		width: 9px;
		height: 9px;
		border-radius: 50%;
		border: 2px solid var(--ion-color-success);
		vertical-align: middle;
	}
	.flash {
		position: absolute;
		transform: translate(12px, 12px);
		max-width: 300px;
		padding: 7px 12px;
		border-radius: 8px;
		background: var(--ion-color-danger);
		color: #fff;
		font-size: 0.8rem;
		box-shadow: var(--s-shadow);
		pointer-events: none;
		z-index: 10;
	}
	.menu {
		position: absolute;
		width: 280px;
		max-height: min(380px, calc(100% - 16px));
		display: flex;
		flex-direction: column;
		background: var(--s-surface);
		border: 1px solid var(--s-border);
		border-radius: 12px;
		box-shadow: 0 10px 34px rgba(0, 0, 0, 0.18);
		z-index: 20;
		padding: 6px;
		cursor: default;
		user-select: none;
	}
	.menu-head {
		font-size: 0.74rem;
		color: var(--s-text-2);
		padding: 6px 8px 8px;
		border-bottom: 1px solid var(--s-border);
		margin-bottom: 4px;
	}
	.menu-head code {
		font-size: 0.72rem;
	}
	.menu-search {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 4px 8px 6px;
		color: var(--s-text-3);
	}
	.menu-search input {
		flex: 1;
		font: inherit;
		font-size: 0.85rem;
		border: 1px solid var(--s-border);
		border-radius: 8px;
		padding: 5px 8px;
		background: var(--s-surface-2);
		color: var(--s-text);
		min-width: 0;
	}
	.menu-list {
		overflow-y: auto;
	}
	.menu-group {
		font-size: 0.66rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--s-text-3);
		padding: 8px 8px 3px;
	}
	.menu button {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		text-align: left;
		border: none;
		background: none;
		font: inherit;
		font-size: 0.85rem;
		color: var(--s-text);
		padding: 6px 8px;
		border-radius: 7px;
		cursor: pointer;
		flex-wrap: wrap;
	}
	.menu button:hover:not(:disabled) {
		background: var(--s-surface-2);
	}
	.menu button:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.menu button .faint {
		font-size: 0.74rem;
		margin-left: auto;
	}
	.menu button ion-icon {
		font-size: 16px;
		color: var(--c, var(--s-text-2));
	}
	.menu button.c-source {
		--c: var(--c-source);
	}
	.menu button.c-query {
		--c: var(--c-query);
	}
	.menu button.c-mining {
		--c: var(--c-mining);
	}
	.menu button.c-analyser {
		--c: var(--c-analyser);
	}
	.menu button.c-condition {
		--c: var(--c-condition);
	}
	.menu button.c-sink {
		--c: var(--c-sink);
	}
	.menu button.c-trigger {
		--c: var(--c-trigger);
	}
	.mi-kind {
		font-size: 0.62rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		padding: 1px 6px;
		border-radius: 4px;
		background: var(--s-surface-sunken);
		color: var(--s-text-2);
	}
	.mi-kind.bind {
		background: rgba(var(--ion-color-secondary-rgb), 0.14);
		color: var(--ion-color-secondary);
	}
	.mi-kind.after {
		background: rgba(var(--ion-color-medium-rgb), 0.16);
	}
	.none {
		padding: 10px;
		font-size: 0.84rem;
	}
</style>
