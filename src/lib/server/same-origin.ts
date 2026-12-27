/**
 * Cross-site request protection for the API proxy.
 *
 * The Siesta API has no authentication, so a page on another site must not be able to make a
 * visitor's browser change anything through the proxy (upload, delete, cancel, reconfigure).
 * Browsers mark such requests: they send `Sec-Fetch-Site`, and `Origin` on every non-GET request.
 *
 * SvelteKit's own check is turned off (see vite.config.ts) because it compares the full origin,
 * scheme included, and adapter-node assumes https when ORIGIN is unset, which refuses every
 * form post of a plain-http deployment. This check compares hosts instead, covers every content
 * type, and uses ORIGIN exactly when it is set.
 */
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isCrossSiteRequest(request: Request, configuredOrigin?: string): boolean {
	if (SAFE_METHODS.has(request.method)) return false;

	const site = request.headers.get('sec-fetch-site');
	if (site === 'same-origin' || site === 'none') return false;

	const origin = request.headers.get('origin');
	if (!origin) {
		// Not a browser request (curl, scripts): CSRF does not apply. A browser that sends
		// neither header for a mutating request does not exist; one that says cross-site does.
		return site === 'cross-site' || site === 'same-site';
	}
	if (origin === 'null') return true;

	if (configuredOrigin) return origin !== configuredOrigin.replace(/\/+$/, '');

	let originHost: string;
	try {
		originHost = new URL(origin).host;
	} catch {
		return true;
	}
	const host =
		request.headers.get('x-forwarded-host')?.split(',')[0].trim() || request.headers.get('host');
	return !host || originHost !== host;
}
