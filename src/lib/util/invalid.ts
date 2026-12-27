import type { Attachment } from 'svelte/attachments';

/**
 * Show an Ionic field (ion-input, ion-select, ion-textarea) as invalid, which also reveals its
 * `error-text`. Classes change through `classList`: a `class` attribute set by Svelte would be
 * rewritten whole on every change, erasing the classes Ionic keeps on the element itself.
 */
export function invalidWhen(invalid: boolean): Attachment<HTMLElement> {
	return (el) => {
		el.classList.toggle('ion-invalid', invalid);
		el.classList.toggle('ion-touched', invalid);
	};
}
