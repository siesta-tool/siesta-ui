/**
 * The backend's state, as the header pill and the blocking screens show it: reachable or not,
 * and whether its API version is one this UI accepts (same major version).
 */
import { api, onConnection, unwrap, type ConnectionEvent } from '#lib/api/client.js';
import { API_VERSION, compareApiVersion, type Compatibility } from '#lib/api/version.js';
import { poll, type Poller } from '#lib/util/poll.js';

export type BackendState = 'checking' | 'ok' | 'unreachable' | 'incompatible';

class Backend {
	state = $state<BackendState>('checking');
	/** The backend's API version, from /health or X-Siesta-API-Version. */
	apiVersion = $state<string | null>(null);
	compatibility = $state<Compatibility>('unknown');
	/** The health message, or why the backend is unreachable. */
	message = $state('');
	lastChecked = $state<Date | null>(null);
	readonly uiApiVersion = API_VERSION;

	#poller: Poller | null = null;

	start(): void {
		if (this.#poller) return;
		onConnection((e) => this.#onConnection(e));
		this.#poller = poll(
			() => this.check(),
			() => (this.state === 'ok' ? 30_000 : 5_000)
		);
	}

	/** Check /health now. */
	async check(): Promise<void> {
		try {
			const health = await unwrap(api.GET('/health'));
			this.message = health.message;
			this.#setVersion(health.api_version ?? null, true);
		} catch {
			// The connection listener has already recorded the failure.
		} finally {
			this.lastChecked = new Date();
		}
	}

	#onConnection(e: ConnectionEvent): void {
		if (e.type === 'unreachable') {
			this.state = 'unreachable';
			this.message = e.error.message;
		} else if (e.apiVersion) {
			this.#setVersion(e.apiVersion, false);
		} else if (this.state === 'unreachable') {
			void this.#poller?.now();
		}
	}

	#setVersion(version: string | null, authoritative: boolean): void {
		const compatibility = compareApiVersion(version);
		if (compatibility === 'unknown' && !authoritative) return;
		this.apiVersion = version;
		this.compatibility = compatibility;
		this.state =
			compatibility === 'incompatible' || compatibility === 'unknown' ? 'incompatible' : 'ok';
	}
}

export const backend = new Backend();
