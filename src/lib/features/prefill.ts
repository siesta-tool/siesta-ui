/** "Run again": the parameters of an earlier task, to prefill an operation page (?from=<pid>). */
import { api, unwrap } from '#lib/api/index.js';
import { methodForPath } from '#lib/features/analysis/methods.js';
import { flatParams } from '#lib/util/task-params.js';

export interface Prefill {
	pid: string;
	endpoint: string;
	params: Record<string, unknown>;
}

export async function loadPrefill(pid: string | null): Promise<Prefill | null> {
	if (!pid) return null;
	try {
		const record = await unwrap(api.GET('/tasks/inspect', { params: { query: { pid } } }));
		return { pid, endpoint: record.endpoint, params: flatParams(record.params) };
	} catch {
		return null;
	}
}

/** The page that runs a task's endpoint again with its parameters, if there is one. */
export function rerunHref(endpoint: string, pid: string): string | null {
	const path = endpoint.split(' ').pop() ?? '';
	const from = `?from=${encodeURIComponent(pid)}`;
	if (path.startsWith('/querying/')) return `/querying${from}`;
	if (path === '/mining/run') return `/mining${from}`;
	if (path.startsWith('/analyser/')) {
		const method = methodForPath(path);
		return method ? `/analysis/${method.id}${from}` : null;
	}
	return null;
}
