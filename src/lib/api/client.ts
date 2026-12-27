/**
 * The one way the UI talks to the Siesta API.
 *
 * Every request goes through `apiFetch`, which targets the UI server's proxy (`/api`), reports
 * reachability and the backend's API version (X-Siesta-API-Version) to whoever listens, and
 * turns fetch failures into ApiErrors. `api` is a typed openapi-fetch client on top of it, for
 * the endpoints that answer directly; task endpoints go through ./tasks.
 */
import createClient from 'openapi-fetch';
import { ApiError, errorFromBody, errorFromThrown } from './errors';
import type { paths } from './schema';

/** Where the UI server proxies the API (see src/routes/api/[...path]/+server.ts). */
export const API_BASE = '/api';

export const PID_HEADER = 'X-Siesta-PID';
export const API_VERSION_HEADER = 'X-Siesta-API-Version';
export const ADMIN_TOKEN_HEADER = 'X-Siesta-Admin-Token';
/** Set by the UI's proxy on its own errors: the backend cannot be reached, or is not allowed. */
export const PROXY_ERROR_HEADER = 'X-Siesta-UI-Proxy';
/** Asks the UI's proxy for another backend than its default (see src/lib/server/backends.ts). */
export const BACKEND_HEADER = 'X-Siesta-UI-Backend';

let backendOverride: string | null = null;

/** Send every request to this Siesta API (one the UI server allows), or to the default (null). */
export function setBackendOverride(url: string | null): void {
	backendOverride = url;
}

export type ConnectionEvent =
	{ type: 'reachable'; apiVersion: string | null } | { type: 'unreachable'; error: ApiError };

const listeners = new Set<(e: ConnectionEvent) => void>();

/** Listen to the reachability and API version seen on every response. Returns an unsubscribe. */
export function onConnection(listener: (e: ConnectionEvent) => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

function emit(e: ConnectionEvent): void {
	for (const l of listeners) l(e);
}

/** fetch against the API: reports the connection state, and throws only ApiErrors. */
export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	if (backendOverride) {
		if (input instanceof Request) input.headers.set(BACKEND_HEADER, backendOverride);
		else {
			const headers = new Headers(init?.headers);
			headers.set(BACKEND_HEADER, backendOverride);
			init = { ...init, headers };
		}
	}
	let res: Response;
	try {
		res = await fetch(input, init);
	} catch (e) {
		const err = errorFromThrown(e);
		if (err.kind === 'network') emit({ type: 'unreachable', error: err });
		throw err;
	}
	if (res.headers.has(PROXY_ERROR_HEADER)) {
		const body = (await res
			.clone()
			.json()
			.catch(() => null)) as { message?: unknown } | null;
		const message =
			typeof body?.message === 'string' ? body.message : 'The Siesta API could not be reached';
		emit({ type: 'unreachable', error: new ApiError('network', message, { status: res.status }) });
	} else {
		emit({ type: 'reachable', apiVersion: res.headers.get(API_VERSION_HEADER) });
	}
	return res;
}

/** Typed client for the endpoints that answer directly (not as tasks). */
export const api = createClient<paths>({
	baseUrl: API_BASE,
	fetch: (request: Request) => apiFetch(request)
});

/**
 * Await an openapi-fetch call and return its data, or throw its failure as an ApiError.
 *
 *   const status = await unwrap(api.GET('/system/status'));
 */
export async function unwrap<T>(
	call: Promise<{ data?: T; error?: unknown; response: Response }>
): Promise<T> {
	const { data, error, response } = await call;
	if (!response.ok) {
		const err = errorFromBody(response.status, error, response.statusText);
		err.pid ??= response.headers.get(PID_HEADER) ?? undefined;
		throw err;
	}
	return data as T;
}
