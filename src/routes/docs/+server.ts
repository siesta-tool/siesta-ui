import { redirect } from '@sveltejs/kit';
import { DOCS_URL } from '#lib/nav.js';

/** /docs: Siesta's documentation lives on its own site. */
export function GET(): never {
	redirect(307, DOCS_URL, { external: true });
}
