import { describe, expect, it } from 'vitest';
import { normalizeApiUrl, resolveBackend } from './backends';

const config = {
	defaultUrl: 'http://siesta-api:8000',
	choices: ['http://other:8000'],
	custom: false
};

describe('normalizeApiUrl', () => {
	it('keeps http(s) base URLs, without trailing slashes, query or credentials', () => {
		expect(normalizeApiUrl(' http://host:8000/ ')).toBe('http://host:8000');
		expect(normalizeApiUrl('https://h.example/siesta/?x=1#y')).toBe('https://h.example/siesta');
		expect(normalizeApiUrl('ftp://host')).toBeNull();
		expect(normalizeApiUrl('http://user:pw@host')).toBeNull();
		expect(normalizeApiUrl('localhost:8000')).toBeNull();
	});
});

describe('resolveBackend', () => {
	it('uses the default without a request', () => {
		expect(resolveBackend(null, config)).toEqual({ ok: true, url: 'http://siesta-api:8000' });
	});
	it('allows only configured backends', () => {
		expect(resolveBackend('http://other:8000/', config)).toEqual({
			ok: true,
			url: 'http://other:8000'
		});
		expect(resolveBackend('http://169.254.169.254', config)).toMatchObject({ ok: false });
	});
	it('allows any http(s) backend when custom URLs are on', () => {
		const open = { ...config, custom: true };
		expect(resolveBackend('http://elsewhere:9000', open)).toEqual({
			ok: true,
			url: 'http://elsewhere:9000'
		});
		expect(resolveBackend('file:///etc/passwd', open)).toMatchObject({ ok: false });
	});
});
