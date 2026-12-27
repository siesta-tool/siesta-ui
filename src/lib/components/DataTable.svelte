<script lang="ts">
	import { arrowDown, arrowUp, chevronBack, chevronForward } from 'ionicons/icons';
	import { toText } from '#lib/util/text.js';

	let {
		rows,
		columns,
		pageSize = 50
	}: {
		rows: Record<string, unknown>[];
		/** Column order; by default the keys of the first rows. */
		columns?: string[];
		pageSize?: number;
	} = $props();

	let sortKey = $state<string | null>(null);
	let sortDir = $state<1 | -1>(1);
	let pageIndex = $state(0);

	const cols = $derived.by(() => {
		if (columns?.length) return columns;
		const keys: string[] = [];
		for (const r of rows.slice(0, 200)) {
			for (const k of Object.keys(r)) if (!keys.includes(k)) keys.push(k);
		}
		return keys;
	});

	const numeric = $derived(
		new Set(
			cols.filter((c) =>
				rows.slice(0, 50).every((r) => r[c] === null || r[c] === '' || isNum(r[c]))
			)
		)
	);

	function isNum(v: unknown): boolean {
		return (
			typeof v === 'number' ||
			(typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))
		);
	}

	const sorted = $derived.by(() => {
		if (!sortKey) return rows;
		const k = sortKey;
		const num = numeric.has(k);
		return [...rows].sort((a, b) => {
			const x = a[k];
			const y = b[k];
			if (x === y) return 0;
			if (x === null || x === undefined) return 1;
			if (y === null || y === undefined) return -1;
			return (num ? Number(x) - Number(y) : toText(x).localeCompare(toText(y))) * sortDir;
		});
	});

	const pages = $derived(Math.max(1, Math.ceil(sorted.length / pageSize)));
	const visible = $derived(sorted.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize));

	$effect(() => {
		if (pageIndex >= pages) pageIndex = pages - 1;
	});

	function sortBy(c: string) {
		if (sortKey === c) sortDir = sortDir === 1 ? -1 : 1;
		else {
			sortKey = c;
			sortDir = numeric.has(c) ? -1 : 1;
		}
		pageIndex = 0;
	}

	const clip = (v: unknown) => {
		const t = show(v);
		return t.length > 120 ? `${t.slice(0, 120)}…` : t;
	};
	const tip = (v: unknown) => {
		const t = show(v);
		return t.length > 60 ? t : undefined;
	};

	/** Decimal numbers sent as strings ("0.6666666666666666"), as Siesta's CSV-based rows are. */
	const DECIMAL = /^-?\d+\.\d+(e[+-]?\d+)?$/i;

	function show(v: unknown): string {
		if (v === null || v === undefined) return '';
		if (typeof v === 'string' && DECIMAL.test(v.trim())) v = Number(v);
		if (typeof v === 'number')
			return Number.isInteger(v)
				? v.toLocaleString()
				: v.toLocaleString(undefined, { maximumFractionDigits: 4 });
		return toText(v);
	}
</script>

<div class="table-wrap">
	<table class="data">
		<thead>
			<tr>
				{#each cols as c (c)}
					<th class={{ num: numeric.has(c) }}>
						<button onclick={() => sortBy(c)}>
							{c}
							{#if sortKey === c}<ion-icon icon={sortDir === 1 ? arrowUp : arrowDown}
								></ion-icon>{/if}
						</button>
					</th>
				{/each}
			</tr>
		</thead>
		<tbody>
			{#each visible as row, i (pageIndex * pageSize + i)}
				<tr>
					{#each cols as c (c)}
						<td class={{ num: numeric.has(c) }} title={tip(row[c])}>{clip(row[c])}</td>
					{/each}
				</tr>
			{:else}
				<tr><td colspan={cols.length || 1} class="faint">No rows.</td></tr>
			{/each}
		</tbody>
	</table>
</div>
{#if sorted.length > pageSize}
	<div class="pager">
		<span class="faint">
			{pageIndex * pageSize + 1}–{Math.min(sorted.length, (pageIndex + 1) * pageSize)} of {sorted.length.toLocaleString()}
		</span>
		<ion-button
			size="small"
			fill="clear"
			disabled={pageIndex === 0}
			aria-label="Previous page"
			onclick={() => pageIndex--}
		>
			<ion-icon slot="icon-only" icon={chevronBack}></ion-icon>
		</ion-button>
		<ion-button
			size="small"
			fill="clear"
			disabled={pageIndex >= pages - 1}
			aria-label="Next page"
			onclick={() => pageIndex++}
		>
			<ion-icon slot="icon-only" icon={chevronForward}></ion-icon>
		</ion-button>
	</div>
{/if}

<style>
	th button {
		all: unset;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	th ion-icon {
		font-size: 12px;
	}
	td {
		max-width: 420px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pager {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 4px;
		margin-top: 8px;
		font-size: 0.82rem;
	}
</style>
