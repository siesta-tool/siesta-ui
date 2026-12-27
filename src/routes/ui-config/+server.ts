/** The backends the UI may use, for its endpoint picker. */
import { SIESTA_API_URL, SIESTA_API_URLS, SIESTA_API_URL_CUSTOM } from '$app/env/private';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () =>
	Response.json(
		{
			default_api: SIESTA_API_URL,
			apis: [SIESTA_API_URL, ...SIESTA_API_URLS.filter((u) => u !== SIESTA_API_URL)],
			custom: SIESTA_API_URL_CUSTOM
		},
		{ headers: { 'Cache-Control': 'no-store' } }
	);
