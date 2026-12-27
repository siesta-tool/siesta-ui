import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';

const IONIC_A11Y_FALSE_POSITIVES = new Set([
	'a11y_click_events_have_key_events',
	'a11y_no_static_element_interactions'
]);

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true,
				// Ionic's elements (ion-button, ...) render native, keyboard-accessible controls in
				// their shadow DOM, which Svelte's a11y checks cannot see.
				warningFilter: (w) =>
					!(IONIC_A11Y_FALSE_POSITIVES.has(w.code) && /<ion-[a-z-]+/.test(w.frame ?? ''))
			},
			adapter: adapter(),
			// The only endpoints that accept writes are the API proxy's, which checks the origin
			// itself (src/lib/server/same-origin.ts); SvelteKit's check would refuse plain-http
			// deployments without ORIGIN.
			csrf: { trustedOrigins: ['*'] }
		})
	],
	build: {
		// Ionic's components make up most of the shared app chunk (about 135 kB gzipped).
		chunkSizeWarningLimit: 800
	},
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
