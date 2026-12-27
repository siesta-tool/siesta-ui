/**
 * The log the user is working on (storage namespace + log name), chosen in the header and used
 * as the default of every operation form. Saved in localStorage.
 */
import { api, unwrap, type Schema } from '#lib/api/index.js';

const KEY = 'siesta-ui:log-context';

class LogContext {
	namespaces = $state<Schema<'NamespaceSummary'>[]>([]);
	loaded = $state(false);
	error = $state<string | null>(null);
	namespace = $state('siesta');
	log = $state('');

	logs = $derived(this.namespaces.find((n) => n.name === this.namespace)?.logs ?? []);

	constructor() {
		if (typeof localStorage !== 'undefined') {
			try {
				const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as {
					namespace?: string;
					log?: string;
				} | null;
				if (saved?.namespace) this.namespace = saved.namespace;
				if (saved?.log) this.log = saved.log;
			} catch {
				// Ignore a corrupt entry.
			}
		}
	}

	async refresh(): Promise<void> {
		try {
			const res = await unwrap(api.GET('/manager/namespaces'));
			this.namespaces = res.namespaces;
			this.loaded = true;
			this.error = null;
			const ns = this.namespaces.find((n) => n.name === this.namespace) ?? this.namespaces[0];
			if (ns && ns.name !== this.namespace) this.select(ns.name, ns.logs[0] ?? '');
			else if (ns && !ns.logs.includes(this.log)) this.select(ns.name, ns.logs[0] ?? '');
		} catch (e) {
			this.error = e instanceof Error ? e.message : String(e);
		}
	}

	select(namespace: string, log: string): void {
		this.namespace = namespace;
		this.log = log;
		localStorage.setItem(KEY, JSON.stringify({ namespace, log }));
	}
}

export const logContext = new LogContext();
