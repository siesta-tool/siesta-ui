/**
 * Proxies /api/* to the Siesta API at SIESTA_API_URL, so the browser only talks to the UI's
 * origin: no CORS configuration is needed, and the API can stay on an internal network. A
 * browser may pick another backend that the server allows (see backends.ts).
 *
 * Request and response bodies are streamed (uploads, result files, long-polls). Timeouts are
 * disabled, because `/tasks/retrieve?wait=true` stays open until a task has finished. When the
 * backend cannot be reached, the proxy answers 502 with a Siesta error body and the
 * X-Siesta-UI-Proxy header, so the client can tell it apart from an answer of the API.
 *
 * Requests that change something must come from the UI itself (see same-origin.ts).
 */
import { SIESTA_API_URL, SIESTA_API_URLS, SIESTA_API_URL_CUSTOM } from '$app/env/private';
import { Agent, fetch as upstreamFetch, type RequestInit as UpstreamInit } from 'undici';
import { BACKEND_HEADER, resolveBackend } from '#lib/server/backends.js';
import { isCrossSiteRequest } from '#lib/server/same-origin.js';
import type { RequestHandler } from './$types';

const agent = new Agent({ headersTimeout: 0, bodyTimeout: 0, connectTimeout: 10_000 });

/** Hop-by-hop headers and headers that describe the client's connection to the UI server. */
const DROP_REQUEST = new Set([
	'connection',
	'keep-alive',
	'proxy-authenticate',
	'proxy-authorization',
	'te',
	'trailer',
	'transfer-encoding',
	'upgrade',
	'host',
	'cookie',
	'origin',
	'referer',
	'accept-encoding',
	BACKEND_HEADER
]);

/** undici decodes compressed bodies, so their encoding and length no longer apply. */
const DROP_RESPONSE = new Set([
	'connection',
	'keep-alive',
	'transfer-encoding',
	'content-encoding',
	'content-length'
]);

const handler: RequestHandler = async ({ request, url }) => {
	if (isCrossSiteRequest(request, process.env.ORIGIN)) {
		return Response.json(
			{ code: 403, message: 'Cross-site requests to the Siesta API are refused' },
			{ status: 403 }
		);
	}

	const backend = resolveBackend(request.headers.get(BACKEND_HEADER), {
		defaultUrl: SIESTA_API_URL,
		choices: SIESTA_API_URLS,
		custom: SIESTA_API_URL_CUSTOM
	});
	if (!backend.ok) {
		return Response.json(
			{ code: 400, message: backend.message },
			{ status: 400, headers: { 'X-Siesta-UI-Proxy': 'refused' } }
		);
	}
	const base = backend.url;
	const target = `${base}${url.pathname.slice('/api'.length) || '/'}${url.search}`;

	const headers = new Headers();
	request.headers.forEach((value, key) => {
		if (!DROP_REQUEST.has(key.toLowerCase())) headers.set(key, value);
	});

	const hasBody = request.method !== 'GET' && request.method !== 'HEAD' && request.body !== null;
	const init: UpstreamInit = {
		method: request.method,
		headers,
		body: hasBody ? request.body : undefined,
		duplex: hasBody ? 'half' : undefined,
		redirect: 'manual',
		signal: request.signal,
		dispatcher: agent
	};

	let upstream;
	try {
		upstream = await upstreamFetch(target, init);
	} catch (e) {
		if (request.signal.aborted) return new Response(null, { status: 499 });
		const cause =
			e instanceof Error ? ((e.cause as Error | undefined)?.message ?? e.message) : String(e);
		return Response.json(
			{
				code: 502,
				message: `The Siesta API at ${base} could not be reached`,
				details: cause
			},
			{ status: 502, headers: { 'X-Siesta-UI-Proxy': 'unreachable' } }
		);
	}

	const responseHeaders = new Headers();
	upstream.headers.forEach((value, key) => {
		if (!DROP_RESPONSE.has(key.toLowerCase())) responseHeaders.append(key, value);
	});

	return new Response(upstream.body as ReadableStream<Uint8Array> | null, {
		status: upstream.status,
		statusText: upstream.statusText,
		headers: responseHeaders
	});
};

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const HEAD = handler;
export const OPTIONS = handler;
