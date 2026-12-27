/** Light, dark or the system's preference; applied as Ionic's dark palette class on <html>. */
export type ThemeMode = 'system' | 'light' | 'dark';

const KEY = 'siesta-ui:theme';

class Theme {
	mode = $state<ThemeMode>('system');
	dark = $state(false);
	#media: MediaQueryList | null = null;

	start(): void {
		this.#media = matchMedia('(prefers-color-scheme: dark)');
		this.#media.addEventListener('change', () => this.#apply());
		const saved = localStorage.getItem(KEY);
		if (saved === 'light' || saved === 'dark' || saved === 'system') this.mode = saved;
		this.#apply();
	}

	set(mode: ThemeMode): void {
		this.mode = mode;
		localStorage.setItem(KEY, mode);
		this.#apply();
	}

	cycle(): void {
		this.set(this.mode === 'system' ? 'light' : this.mode === 'light' ? 'dark' : 'system');
	}

	#apply(): void {
		this.dark = this.mode === 'dark' || (this.mode === 'system' && !!this.#media?.matches);
		document.documentElement.classList.toggle('ion-palette-dark', this.dark);
	}
}

export const theme = new Theme();
