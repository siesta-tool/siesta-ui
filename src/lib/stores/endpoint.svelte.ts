/**
 * The Siesta API this browser uses. The UI server proxies to its default (SIESTA_API_URL)
 * unless the user picks another one that the server allows; the choice is kept in localStorage.
 * Switching reloads the app, so no state of the previous backend (tasks, logs) carries over.
 */
import { setBackendOverride } from '#lib/api/client.js';

const KEY = 'siesta-ui:api-url';

export interface EndpointConfig {
	default_api: string;
	/** The backends the server offers, the default first. */
	apis: string[];
	/** Whether any URL may be entered. */
	custom: boolean;
}

class Endpoint {
	config = $state<EndpointConfig | null>(null);
	/** The user's choice; null means the server's default. */
	selected = $state<string | null>(null);
	dialogOpen = $state(false);

	current = $derived(this.selected ?? this.config?.default_api ?? null);

	start(): void {
		if (typeof localStorage === 'undefined') return;
		this.selected = localStorage.getItem(KEY) || null;
		setBackendOverride(this.selected);
		void this.load();
	}

	async load(): Promise<void> {
		try {
			const res = await fetch('/ui-config', { cache: 'no-store' });
			if (res.ok) this.config = (await res.json()) as EndpointConfig;
		} catch {
			// The picker then offers what it can.
		}
	}

	open(): void {
		// The server's choices change only when it restarts, which reloads the app anyway.
		if (!this.config) void this.load();
		this.dialogOpen = true;
	}

	/** Use this API (null: the server's default) and reload the app. */
	use(url: string | null): void {
		const choice = url && url !== this.config?.default_api ? url : null;
		if (choice) localStorage.setItem(KEY, choice);
		else localStorage.removeItem(KEY);
		location.reload();
	}
}

export const endpoint = new Endpoint();
