import { describe, expect, it } from 'vitest';
import { isCrossSiteRequest } from './same-origin';

const req = (method: string, headers: Record<string, string>) =>
	new Request('http://ui.local/api/x', { method, headers });

describe('isCrossSiteRequest', () => {
	it('lets safe methods through', () => {
		expect(
			isCrossSiteRequest(req('GET', { origin: 'http://evil.example', host: 'ui.local' }))
		).toBe(false);
	});

	it('accepts same-origin browser requests over plain http', () => {
		expect(
			isCrossSiteRequest(req('POST', { origin: 'http://ui.local:3000', host: 'ui.local:3000' }))
		).toBe(false);
		expect(
			isCrossSiteRequest(req('DELETE', { 'sec-fetch-site': 'same-origin', host: 'ui.local' }))
		).toBe(false);
	});

	it('refuses other origins', () => {
		expect(
			isCrossSiteRequest(req('POST', { origin: 'http://evil.example', host: 'ui.local:3000' }))
		).toBe(true);
		expect(isCrossSiteRequest(req('POST', { origin: 'null', host: 'ui.local' }))).toBe(true);
		expect(
			isCrossSiteRequest(req('POST', { 'sec-fetch-site': 'cross-site', host: 'ui.local' }))
		).toBe(true);
	});

	it('uses the forwarded host behind a reverse proxy', () => {
		expect(
			isCrossSiteRequest(
				req('PUT', {
					origin: 'https://siesta.example',
					host: 'ui:3000',
					'x-forwarded-host': 'siesta.example'
				})
			)
		).toBe(false);
	});

	it('requires the exact ORIGIN when it is configured', () => {
		const r = req('POST', { origin: 'http://siesta.example', host: 'siesta.example' });
		expect(isCrossSiteRequest(r, 'https://siesta.example')).toBe(true);
		expect(isCrossSiteRequest(r, 'http://siesta.example/')).toBe(false);
	});

	it('lets non-browser clients through', () => {
		expect(isCrossSiteRequest(req('POST', { host: 'ui.local' }))).toBe(false);
	});
});
