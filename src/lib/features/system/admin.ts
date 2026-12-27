/**
 * Configuration changes (/system/update, /reset, /restart), with what they can run into:
 * 401 asks for the admin token and retries; 409 (streams active, or tasks still running after
 * the drain timeout) offers to retry with `force`, which cancels running tasks.
 */
import { isApiError } from '#lib/api/index.js';
import { adminToken } from '#lib/stores/adminToken.svelte.js';
import { confirmAction, promptValue } from '#lib/stores/confirm.js';

export interface AdminOptions {
	token: string | undefined;
	force: boolean;
}

function detailsText(details: unknown): string {
	if (details === null || details === undefined) return '';
	if (typeof details === 'string') return ` ${details}`;
	try {
		return ` (${JSON.stringify(details)})`;
	} catch {
		return '';
	}
}

/** Run a change; resolves to null if the user gave up (no token, no force). */
export async function adminChange<T>(call: (o: AdminOptions) => Promise<T>): Promise<T | null> {
	let force = false;
	for (let attempt = 0; attempt < 5; attempt++) {
		try {
			return await call({ token: adminToken.value || undefined, force });
		} catch (e) {
			if (!isApiError(e)) throw e;
			if (e.kind === 'unauthorized') {
				const token = await promptValue({
					header: 'Admin token required',
					message: adminToken.value
						? 'The admin token was not accepted. Enter the value of SIESTA_ADMIN_TOKEN.'
						: 'This backend requires an admin token for configuration changes (SIESTA_ADMIN_TOKEN). It is kept for this tab only.',
					type: 'password',
					placeholder: 'Admin token',
					action: 'Continue'
				});
				if (token === null) return null;
				adminToken.set(token.trim());
				continue;
			}
			if (e.kind === 'conflict' && !force) {
				const ok = await confirmAction({
					header: 'Siesta is busy',
					message: `${e.message}${detailsText(e.details)} Force the change? Running tasks are cancelled.`,
					action: 'Force',
					danger: true
				});
				if (!ok) return null;
				force = true;
				continue;
			}
			throw e;
		}
	}
	return null;
}

export const tokenHeader = (token: string | undefined) =>
	token ? { 'X-Siesta-Admin-Token': token } : {};
