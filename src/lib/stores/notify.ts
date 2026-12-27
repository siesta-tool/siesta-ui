/** Toasts, through Ionic's toast controller. */
import { goto } from '$app/navigation';
import { toastController } from '@ionic/core/components';
import { isApiError } from '#lib/api/index.js';

type Tone = 'success' | 'danger' | 'warning' | 'medium' | 'primary';

async function present(
	message: string,
	color: Tone,
	link?: { text: string; href: string },
	duration = 4500
) {
	const toast = await toastController.create({
		message,
		color,
		duration,
		position: 'bottom',
		buttons: [
			...(link ? [{ text: link.text, handler: () => void goto(link.href) }] : []),
			{ text: 'Dismiss', role: 'cancel' }
		]
	});
	await toast.present();
}

/** Present a toast without waiting for it. */
function show(...args: Parameters<typeof present>): void {
	void present(...args);
}

export const notify = {
	success: (message: string, link?: { text: string; href: string }) =>
		show(message, 'success', link),
	info: (message: string, link?: { text: string; href: string }) => show(message, 'primary', link),
	warning: (message: string, link?: { text: string; href: string }) =>
		show(message, 'warning', link, 7000),
	/** Show an error; aborted requests are ignored. */
	error(e: unknown, prefix?: string) {
		if (isApiError(e) && e.kind === 'aborted') return;
		const message = e instanceof Error ? e.message : String(e);
		const link =
			isApiError(e) && e.pid
				? { text: 'Task', href: `/tasks/${encodeURIComponent(e.pid)}` }
				: undefined;
		show(prefix ? `${prefix}: ${message}` : message, 'danger', link, 8000);
	}
};
