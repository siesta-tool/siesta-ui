<script lang="ts">
	import type { Snippet } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { menuController } from '@ionic/core/components';
	import {
		cloudOfflineOutline,
		contrastOutline,
		moonOutline,
		openOutline,
		pulseOutline,
		sunnyOutline,
		warningOutline
	} from 'ionicons/icons';
	import logo from '#lib/assets/siesta-logo.png';
	import { NAV, navItemFor } from '#lib/nav.js';
	import { backend } from '#lib/stores/backend.svelte.js';
	import { tasks } from '#lib/stores/tasks.svelte.js';
	import { theme } from '#lib/stores/theme.svelte.js';
	import { endpoint } from '#lib/stores/endpoint.svelte.js';
	import BackendPill from './BackendPill.svelte';
	import EndpointDialog from './EndpointDialog.svelte';
	import LogPicker from './LogPicker.svelte';
	import TaskPanel from './TaskPanel.svelte';

	let { children }: { children: Snippet } = $props();

	let content: HTMLElement & { scrollToTop?: (ms?: number) => Promise<void> };

	const current = $derived(navItemFor(page.url.pathname));
	const themeIcon = $derived(
		theme.mode === 'system' ? contrastOutline : theme.mode === 'dark' ? moonOutline : sunnyOutline
	);

	afterNavigate(() => {
		void content?.scrollToTop?.(0);
		void menuController.close('nav');
	});
</script>

<svelte:head>
	<title>{current ? `${current.label} · Siesta` : 'Siesta'}</title>
</svelte:head>

<ion-app>
	<ion-split-pane content-id="main" when="lg">
		<ion-menu content-id="main" menu-id="nav" type="overlay">
			<nav class="sidebar">
				<a class="brand" href="/">
					<img src={logo} alt="Siesta" />
				</a>
				{#each NAV as group (group.group)}
					<div class="group">{group.group}</div>
					{#each group.items as item (item.href)}
						<a
							class={['nav-item', { active: current?.href === item.href }]}
							href={item.href}
							aria-current={current?.href === item.href ? 'page' : undefined}
							target={item.external ? '_blank' : undefined}
							rel={item.external ? 'noopener noreferrer' : undefined}
						>
							<ion-icon icon={item.icon} aria-hidden="true"></ion-icon>
							<span>{item.label}</span>
							{#if item.external}
								<ion-icon class="external" icon={openOutline} aria-label="opens in a new tab"
								></ion-icon>
							{/if}
							{#if item.href === '/tasks' && tasks.active.length}
								<span class="count">{tasks.active.length}</span>
							{/if}
						</a>
					{/each}
				{/each}
				<div class="foot faint">
					UI for API {backend.uiApiVersion}
				</div>
			</nav>
		</ion-menu>

		<div class="ion-page" id="main">
			<ion-header class="ion-no-border">
				<ion-toolbar>
					<ion-buttons slot="start">
						<ion-menu-button menu="nav"></ion-menu-button>
					</ion-buttons>
					<div class="title">
						<span class="label">{current?.label ?? 'Siesta'}</span>
					</div>
					<div slot="end" class="actions">
						<LogPicker />
						<BackendPill />
						<ion-button
							fill="clear"
							color="medium"
							title="Theme: {theme.mode}"
							aria-label="Switch theme"
							onclick={() => theme.cycle()}
						>
							<ion-icon slot="icon-only" icon={themeIcon}></ion-icon>
						</ion-button>
						<button
							class="tasks-btn"
							onclick={() => menuController.open('tasks')}
							aria-label="Running tasks"
						>
							<ion-icon icon={pulseOutline} aria-hidden="true"></ion-icon>
							<span>Tasks</span>
							{#if tasks.active.length}<span class="badge">{tasks.active.length}</span>{/if}
						</button>
					</div>
				</ion-toolbar>
			</ion-header>

			<ion-content bind:this={content}>
				{#if backend.state === 'incompatible'}
					<div class="blocker">
						<div class="card">
							<ion-icon icon={warningOutline} class="big danger" aria-hidden="true"></ion-icon>
							<h1>Incompatible Siesta backend</h1>
							<p>
								This UI was built for API version <b>{backend.uiApiVersion}</b>, but the backend
								reports
								<b>{backend.apiVersion ?? 'no version'}</b>. The major versions must match.
							</p>
							<p class="muted">
								Use a siesta-ui image built for this backend, or upgrade the backend.
							</p>
							<div class="blocker-actions">
								<ion-button onclick={() => backend.check()}>Check again</ion-button>
								<ion-button fill="outline" onclick={() => endpoint.open()}>
									Use another API
								</ion-button>
							</div>
						</div>
					</div>
				{:else}
					{#if backend.state === 'unreachable'}
						<div class="offline">
							<ion-icon icon={cloudOfflineOutline} aria-hidden="true"></ion-icon>
							<span>
								<b>The Siesta API cannot be reached.</b>
								{backend.message.replace(/\.$/, '')}. Retrying…
							</span>
							<ion-button size="small" fill="clear" color="danger" onclick={() => endpoint.open()}>
								Change API
							</ion-button>
							<ion-button
								size="small"
								fill="outline"
								color="danger"
								onclick={() => backend.check()}
							>
								Retry now
							</ion-button>
						</div>
					{/if}
					{@render children()}
				{/if}
			</ion-content>
		</div>
	</ion-split-pane>

	<EndpointDialog />

	<ion-menu side="end" menu-id="tasks" content-id="main" type="overlay" class="tasks-menu">
		<TaskPanel />
	</ion-menu>
</ion-app>

<style>
	ion-split-pane {
		--side-width: 240px;
		--side-max-width: 240px;
		--border: 1px solid var(--s-border);
	}
	.sidebar {
		display: flex;
		flex-direction: column;
		height: 100%;
		padding: 18px 12px 14px;
		background: var(--s-sidebar);
		overflow-y: auto;
	}
	.brand {
		display: block;
		padding: 4px 10px 18px;
	}
	.brand img {
		width: 128px;
		display: block;
	}
	:global(.ion-palette-dark) .brand img {
		filter: brightness(1.35) saturate(1.1);
	}
	.group {
		font-size: 0.7rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: var(--s-text-3);
		padding: 14px 12px 6px;
	}
	.nav-item {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 9px 12px;
		margin: 1px 0;
		border-radius: 10px;
		color: var(--s-text-2);
		text-decoration: none;
		font-weight: 550;
		font-size: 0.92rem;
		transition:
			background 0.15s,
			color 0.15s;
	}
	.nav-item ion-icon {
		font-size: 19px;
	}
	.nav-item:hover {
		background: var(--s-surface-sunken);
		color: var(--s-text);
	}
	.nav-item.active {
		background: rgba(var(--ion-color-primary-rgb), 0.11);
		color: var(--ion-color-primary);
	}
	.nav-item ion-icon.external {
		margin-left: auto;
		font-size: 14px;
		opacity: 0.6;
	}
	.count {
		margin-left: auto;
		min-width: 20px;
		height: 20px;
		padding: 0 6px;
		border-radius: 10px;
		background: var(--ion-color-primary);
		color: var(--ion-color-primary-contrast);
		font-size: 0.72rem;
		font-weight: 700;
		display: grid;
		place-items: center;
	}
	.foot {
		margin-top: auto;
		padding: 16px 12px 0;
		font-size: 0.75rem;
	}

	ion-toolbar {
		--background: var(--s-surface);
		--border-width: 0 0 1px 0;
		--border-color: var(--s-border);
		--min-height: 60px;
		--padding-start: 12px;
		--padding-end: 16px;
	}
	.title {
		padding-left: 8px;
	}
	.title .label {
		font-weight: 700;
		font-size: 1.05rem;
	}
	/* With the sidebar visible, pages carry their own title. */
	@media (min-width: 992px) {
		.title {
			visibility: hidden;
		}
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.tasks-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 34px;
		padding: 0 12px;
		border-radius: 10px;
		border: none;
		background: var(--s-accent-gradient);
		color: #fff;
		font: inherit;
		font-size: 0.85rem;
		font-weight: 600;
		cursor: pointer;
	}
	.tasks-btn ion-icon {
		font-size: 17px;
	}
	.tasks-btn .badge {
		background: rgba(255, 255, 255, 0.25);
		border-radius: 8px;
		padding: 0 7px;
		font-size: 0.75rem;
	}
	@media (max-width: 860px) {
		.actions :global(.picker),
		.tasks-btn span:not(.badge) {
			display: none;
		}
	}

	.tasks-menu {
		--width: 380px;
	}

	.offline {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 28px;
		background: rgba(var(--ion-color-danger-rgb), 0.09);
		border-bottom: 1px solid rgba(var(--ion-color-danger-rgb), 0.3);
		font-size: 0.88rem;
	}
	.offline ion-icon {
		color: var(--ion-color-danger);
		font-size: 20px;
	}
	.offline ion-button {
		margin-left: auto;
	}

	.blocker {
		display: grid;
		place-items: center;
		min-height: 70vh;
		padding: 24px;
	}
	.blocker .card {
		max-width: 560px;
		padding: 32px;
		text-align: center;
	}
	.big {
		font-size: 44px;
	}
	.danger {
		color: var(--ion-color-danger);
	}
	.blocker-actions {
		display: flex;
		gap: 8px;
		justify-content: center;
	}
</style>
