/**
 * Log metadata (counts, time range, activity alphabet), kept for the session.
 *
 * GET /manager/log_metadata runs as a task, so every call adds to the task history: it is
 * fetched only when a page needs it, once per log, and again only when asked to or after the
 * log was indexed.
 */
import type { Schema } from '#lib/api/index.js';
import { runQuiet } from '#lib/features/run.svelte.js';

export type LogMetadata = Schema<'LogMetadataResponse'>;

interface Entry {
	data: LogMetadata | null;
	loading: boolean;
	error: string | null;
	withPairs: boolean;
}

const key = (ns: string, log: string) => `${ns}\u0000${log}`;

class MetadataCache {
	entries = $state<Record<string, Entry>>({});
	#pending = new Map<string, Promise<LogMetadata | null>>();

	get(ns: string, log: string): Entry | undefined {
		return this.entries[key(ns, log)];
	}

	/** Load the metadata unless it is loaded (or loading) already. */
	ensure(ns: string, log: string, options: { pairs?: boolean } = {}): Promise<LogMetadata | null> {
		const e = this.get(ns, log);
		if (e?.data && (!options.pairs || e.withPairs)) return Promise.resolve(e.data);
		return this.load(ns, log, options);
	}

	load(ns: string, log: string, options: { pairs?: boolean } = {}): Promise<LogMetadata | null> {
		const k = key(ns, log);
		const pending = this.#pending.get(k);
		if (pending) return pending;
		const prev = this.entries[k];
		this.entries[k] = {
			data: prev?.data ?? null,
			loading: true,
			error: null,
			withPairs: prev?.withPairs ?? false
		};
		const p = runQuiet('manager_log_metadata', {
			query: {
				log_name: log,
				storage_namespace: ns,
				include_alphabet: true,
				include_indexed_pairs: options.pairs ?? false
			}
		})
			.then((r) => {
				const data = r.kind === 'json' ? r.data : null;
				this.entries[k] = { data, loading: false, error: null, withPairs: !!options.pairs };
				return data;
			})
			.catch((e: unknown) => {
				this.entries[k] = {
					data: prev?.data ?? null,
					loading: false,
					error: e instanceof Error ? e.message : String(e),
					withPairs: prev?.withPairs ?? false
				};
				return null;
			})
			.finally(() => this.#pending.delete(k));
		this.#pending.set(k, p);
		return p;
	}

	/** Forget a log's metadata, e.g. after it was indexed or deleted. */
	invalidate(ns: string, log?: string): void {
		for (const k of Object.keys(this.entries)) {
			if (log === undefined ? k.startsWith(`${ns}\u0000`) : k === key(ns, log)) {
				delete this.entries[k];
			}
		}
	}
}

export const metadata = new MetadataCache();
