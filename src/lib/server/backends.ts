/**
 * Which Siesta API a request is proxied to. The browser may ask for another backend than the
 * default (header X-Siesta-UI-Backend); the server allows only those it was configured with,
 * unless SIESTA_API_URL_CUSTOM allows any.
 */
export const BACKEND_HEADER = 'x-siesta-ui-backend';

export interface BackendConfig {
	/** SIESTA_API_URL. */
	defaultUrl: string;
	/** SIESTA_API_URLS. */
	choices: string[];
	/** SIESTA_API_URL_CUSTOM. */
	custom: boolean;
}

/** An http(s) base URL without a trailing slash, query or fragment; null if it is none. */
export function normalizeApiUrl(value: string | null | undefined): string | null {
	const text = (value ?? '').trim();
	if (!text) return null;
	let u: URL;
	try {
		u = new URL(text);
	} catch {
		return null;
	}
	if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return null;
	return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

export type Resolved = { ok: true; url: string } | { ok: false; message: string };

/** The backend for a request that asks for `requested` (none: the default). */
export function resolveBackend(requested: string | null, config: BackendConfig): Resolved {
	if (!requested) return { ok: true, url: config.defaultUrl };
	const url = normalizeApiUrl(requested);
	if (!url) return { ok: false, message: `Not an http(s) URL: ${requested}` };
	if (url === config.defaultUrl || config.choices.includes(url) || config.custom) {
		return { ok: true, url };
	}
	return {
		ok: false,
		message: `The UI server is not configured to reach ${url}. Add it to SIESTA_API_URLS, or set SIESTA_API_URL_CUSTOM=true.`
	};
}
