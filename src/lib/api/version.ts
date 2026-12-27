import { API_VERSION } from './meta';

export { API_VERSION };

/**
 * How a backend's API version relates to the one the UI was built against:
 * - `compatible`: same major, same or newer minor
 * - `older-minor`: same major, older minor; endpoints added since may be missing (404)
 * - `incompatible`: a different major; the UI refuses the backend
 * - `unknown`: the version is missing or not semantic
 */
export type Compatibility = 'compatible' | 'older-minor' | 'incompatible' | 'unknown';

function parse(version: string | null | undefined): [number, number, number] | null {
	const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version?.trim() ?? '');
	return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function compareApiVersion(
	server: string | null | undefined,
	built: string = API_VERSION
): Compatibility {
	const s = parse(server);
	const b = parse(built);
	if (!s || !b) return 'unknown';
	if (s[0] !== b[0]) return 'incompatible';
	return s[1] < b[1] ? 'older-minor' : 'compatible';
}
