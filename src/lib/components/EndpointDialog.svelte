<script lang="ts">
	import { checkmarkCircle, closeCircle, serverOutline } from 'ionicons/icons';
	import { BACKEND_HEADER } from '#lib/api/client.js';
	import { compareApiVersion } from '#lib/api/version.js';
	import { endpoint } from '#lib/stores/endpoint.svelte.js';
	import { toText } from '#lib/util/text.js';

	const OTHER = '__other__';

	let dialog: HTMLDialogElement;

	$effect(() => {
		if (endpoint.dialogOpen && !dialog.open) dialog.showModal();
		else if (!endpoint.dialogOpen && dialog.open) dialog.close();
	});

	let choice = $state('');
	let other = $state('');
	let test = $state<{ ok: boolean; text: string } | null>(null);
	let testing = $state(false);

	const apis = $derived(endpoint.config?.apis ?? []);
	const target = $derived(choice === OTHER ? other.trim().replace(/\/+$/, '') : choice);
	const valid = $derived(/^https?:\/\/[^/\s]+/.test(target));

	// Start from the API in use whenever the dialog opens.
	$effect(() => {
		if (!endpoint.dialogOpen) return;
		const current = endpoint.current ?? '';
		if (apis.includes(current)) {
			choice = current;
			other = '';
		} else {
			choice = OTHER;
			other = current;
		}
		test = null;
	});

	async function runTest() {
		if (!valid) return;
		testing = true;
		test = null;
		try {
			// A plain fetch: the API in use keeps reporting its own state meanwhile.
			const res = await fetch('/api/health', { headers: { [BACKEND_HEADER]: target } });
			const body = (await res.json().catch(() => null)) as {
				message?: unknown;
				api_version?: unknown;
			} | null;
			if (!res.ok) {
				test = { ok: false, text: toText(body?.message, `HTTP ${res.status}`) };
				return;
			}
			const version = toText(body?.api_version, '') || null;
			const compat = compareApiVersion(version);
			test =
				compat === 'compatible' || compat === 'older-minor'
					? {
							ok: true,
							text: `Reachable, API ${version}${compat === 'older-minor' ? ' (older than this UI: some features may be missing)' : ''}`
						}
					: {
							ok: false,
							text: `Reachable, but API ${version ?? '(no version)'} is not supported by this UI`
						};
		} catch (e) {
			test = { ok: false, text: e instanceof Error ? e.message : String(e) };
		} finally {
			testing = false;
		}
	}

	const value = (e: Event) => toText((e as CustomEvent<{ value: unknown }>).detail.value, '');
</script>

<dialog
	bind:this={dialog}
	class="endpoint-modal"
	aria-labelledby="endpoint-title"
	onclose={() => (endpoint.dialogOpen = false)}
	onclick={(e) => {
		if (e.target === dialog) dialog.close(); // a click on the backdrop
	}}
>
	<div class="dialog">
		<div class="head">
			<ion-icon icon={serverOutline} aria-hidden="true"></ion-icon>
			<div>
				<h2 id="endpoint-title">Siesta API</h2>
				<p class="muted">The backend this browser works with. The UI reloads to switch.</p>
			</div>
		</div>

		{#if !endpoint.config}
			<p class="faint">Loading the APIs the UI server offers…</p>
		{:else}
			<ion-radio-group
				value={choice}
				onionChange={(e: Event) => ((choice = value(e)), (test = null))}
			>
				{#each apis as url (url)}
					<ion-radio value={url} label-placement="end" justify="start">
						<code>{url}</code>{#if url === endpoint.config?.default_api}<span class="tag">
								default
							</span>{/if}
					</ion-radio>
				{/each}
				{#if endpoint.config?.custom}
					<ion-radio value={OTHER} label-placement="end" justify="start">Another URL</ion-radio>
				{/if}
			</ion-radio-group>
		{/if}

		{#if choice === OTHER}
			<ion-input
				label="API URL"
				label-placement="stacked"
				fill="outline"
				placeholder="http://siesta-api:8000"
				value={other}
				helper-text="As the UI server reaches it, not as your browser does"
				onionInput={(e: Event) => ((other = value(e)), (test = null))}
			></ion-input>
		{:else if endpoint.config && !endpoint.config.custom}
			<p class="faint note">
				Other APIs can be offered with SIESTA_API_URLS on the UI server, or any URL allowed with
				SIESTA_API_URL_CUSTOM=true.
			</p>
		{/if}

		{#if test}
			<div class={['test', test.ok ? 'ok' : 'bad']} role="status">
				<ion-icon icon={test.ok ? checkmarkCircle : closeCircle} aria-hidden="true"></ion-icon>
				<span>{test.text}</span>
			</div>
		{/if}

		<div class="actions">
			<ion-button fill="clear" color="medium" onclick={() => dialog.close()}> Cancel </ion-button>
			<span class="spacer"></span>
			<ion-button fill="outline" disabled={!valid || testing} onclick={() => void runTest()}>
				{testing ? 'Testing…' : 'Test'}
			</ion-button>
			<ion-button
				disabled={!valid || target === endpoint.current}
				onclick={() => endpoint.use(target)}
			>
				Use this API
			</ion-button>
		</div>
	</div>
</dialog>

<style>
	.endpoint-modal {
		width: min(520px, calc(100vw - 32px));
		padding: 0;
		border: 1px solid var(--s-border);
		border-radius: 14px;
		box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
		background: var(--s-surface);
	}
	.endpoint-modal::backdrop {
		background: rgba(15, 18, 34, 0.45);
	}
	.dialog {
		padding: 22px 24px 18px;
		display: flex;
		flex-direction: column;
		gap: 14px;
		background: var(--s-surface);
		color: var(--s-text);
	}
	.head {
		display: flex;
		gap: 12px;
		align-items: flex-start;
	}
	.head ion-icon {
		font-size: 26px;
		color: var(--ion-color-primary);
		margin-top: 2px;
	}
	h2 {
		margin: 0;
		font-size: 1.1rem;
	}
	.head p {
		margin: 2px 0 0;
		font-size: 0.86rem;
	}
	ion-radio-group {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.tag {
		margin-left: 8px;
		font-size: 0.72rem;
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--s-surface-sunken);
		color: var(--s-text-2);
	}
	ion-input {
		--border-radius: 8px;
	}
	.note {
		margin: 0;
		font-size: 0.8rem;
	}
	.test {
		display: flex;
		gap: 8px;
		align-items: flex-start;
		font-size: 0.86rem;
		padding: 10px 12px;
		border-radius: 8px;
	}
	.test.ok {
		background: rgba(var(--ion-color-success-rgb), 0.08);
	}
	.test.ok ion-icon {
		color: var(--ion-color-success);
	}
	.test.bad {
		background: rgba(var(--ion-color-danger-rgb), 0.08);
	}
	.test.bad ion-icon {
		color: var(--ion-color-danger);
	}
	.test ion-icon {
		font-size: 18px;
		flex: none;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.spacer {
		flex: 1;
	}
</style>
