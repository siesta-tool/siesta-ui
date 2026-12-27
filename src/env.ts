import { defineEnvVars } from '@sveltejs/kit/env';
import { normalizeApiUrl } from '#lib/server/backends.js';

const url = (name: string) => (value: string) => {
	const u = normalizeApiUrl(value);
	if (!u) throw new Error(`${name} must hold http(s) URLs, got "${value}"`);
	return u;
};

/** Environment variables of the UI server, read when it starts (not at build time). */
export const variables = defineEnvVars({
	SIESTA_API_URL: {
		description:
			'Base URL of the Siesta API that /api/* is proxied to by default, e.g. http://siesta-api:8000',
		schema: (value) => url('SIESTA_API_URL')(value?.trim() || 'http://localhost:8000')
	},
	SIESTA_API_URLS: {
		description:
			'Other Siesta APIs that users may switch to in the UI, comma-separated (default: none)',
		schema: (value) =>
			(value ?? '')
				.split(',')
				.map((s) => s.trim())
				.filter(Boolean)
				.map(url('SIESTA_API_URLS'))
	},
	SIESTA_API_URL_CUSTOM: {
		description:
			'Whether users may enter any API URL in the UI ("true"/"false", default false). The UI server then sends requests to whatever address is entered: enable it only where every user may reach every address the server can.',
		schema: (value) => {
			const v = (value ?? '').trim().toLowerCase();
			if (v === '' || v === 'false' || v === '0') return false;
			if (v === 'true' || v === '1') return true;
			throw new Error(`SIESTA_API_URL_CUSTOM must be true or false, got "${value}"`);
		}
	}
});
