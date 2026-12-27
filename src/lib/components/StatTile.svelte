<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		label,
		value,
		icon,
		tone = 'neutral',
		children
	}: {
		label: string;
		value: string;
		icon?: string;
		tone?: 'neutral' | 'good' | 'warning' | 'critical' | 'accent';
		children?: Snippet;
	} = $props();
</script>

<div class="tile card tone-{tone}">
	<div class="top">
		<span class="label">{label}</span>
		{#if icon}<span class="icon"><ion-icon {icon} aria-hidden="true"></ion-icon></span>{/if}
	</div>
	<div class="value">{value}</div>
	{#if children}<div class="detail">{@render children()}</div>{/if}
</div>

<style>
	.tile {
		display: flex;
		flex-direction: column;
		gap: 6px;
		position: relative;
		overflow: hidden;
	}
	.tile::before {
		content: '';
		position: absolute;
		inset: 0 auto 0 0;
		width: 3px;
		background: var(--accent, transparent);
	}
	.top {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	.label {
		font-size: 0.78rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--s-text-2);
	}
	.icon {
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		border-radius: 9px;
		background: rgba(var(--accent-rgb, var(--ion-color-medium-rgb)), 0.12);
		color: var(--accent, var(--ion-color-medium));
		font-size: 18px;
	}
	.value {
		font-size: 1.55rem;
		font-weight: 700;
		letter-spacing: -0.02em;
		line-height: 1.2;
	}
	.detail {
		font-size: 0.82rem;
		color: var(--s-text-2);
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.tone-good {
		--accent: var(--ion-color-success);
		--accent-rgb: var(--ion-color-success-rgb);
	}
	.tone-warning {
		--accent: var(--ion-color-warning);
		--accent-rgb: var(--ion-color-warning-rgb);
	}
	.tone-critical {
		--accent: var(--ion-color-danger);
		--accent-rgb: var(--ion-color-danger-rgb);
	}
	.tone-accent {
		--accent: var(--ion-color-primary);
		--accent-rgb: var(--ion-color-primary-rgb);
	}
</style>
