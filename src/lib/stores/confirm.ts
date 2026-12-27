/** Confirmation dialogs, through Ionic's alert controller. */
import { alertController } from '@ionic/core/components';

/**
 * Ask to confirm a destructive action by typing the name of what it destroys.
 * Resolves to true only if the name was typed and the action confirmed.
 */
export async function confirmByName(options: {
	header: string;
	message: string;
	name: string;
	action: string;
}): Promise<boolean> {
	const alert = await alertController.create({
		header: options.header,
		message: `${options.message} Type ${options.name} to confirm.`,
		cssClass: 'confirm-danger',
		inputs: [
			{ name: 'name', type: 'text', placeholder: options.name, attributes: { autocomplete: 'off' } }
		],
		buttons: [
			{ text: 'Cancel', role: 'cancel' },
			{
				text: options.action,
				role: 'confirm',
				cssClass: 'danger',
				handler: (data: { name?: string }) => (data.name ?? '').trim() === options.name
			}
		]
	});
	await alert.present();
	const { role } = await alert.onDidDismiss();
	return role === 'confirm';
}

/** A plain yes/no confirmation. */
export async function confirmAction(options: {
	header: string;
	message: string;
	action: string;
	danger?: boolean;
}): Promise<boolean> {
	const alert = await alertController.create({
		header: options.header,
		message: options.message,
		buttons: [
			{ text: 'Cancel', role: 'cancel' },
			{ text: options.action, role: 'confirm', cssClass: options.danger ? 'danger' : undefined }
		]
	});
	await alert.present();
	const { role } = await alert.onDidDismiss();
	return role === 'confirm';
}

/** Ask for a value, e.g. the admin token. Resolves to null when cancelled. */
export async function promptValue(options: {
	header: string;
	message: string;
	placeholder?: string;
	type?: 'text' | 'password';
	action?: string;
}): Promise<string | null> {
	const alert = await alertController.create({
		header: options.header,
		message: options.message,
		inputs: [{ name: 'value', type: options.type ?? 'text', placeholder: options.placeholder }],
		buttons: [
			{ text: 'Cancel', role: 'cancel' },
			{ text: options.action ?? 'OK', role: 'confirm' }
		]
	});
	await alert.present();
	const { role, data } = await alert.onDidDismiss<{ values?: { value?: string } }>();
	return role === 'confirm' ? (data?.values?.value ?? '') : null;
}
