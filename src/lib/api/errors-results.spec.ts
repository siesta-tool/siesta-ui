import { describe, expect, it } from 'vitest';
import { errorFromBody, errorFromResponse, errorFromThrown, isErrorBody } from './errors';
import { decodeResult, filenameFromDisposition, mediaKind } from './results';
import { compareApiVersion } from './version';

describe('errors', () => {
	it('maps Siesta error bodies by status', () => {
		const err = errorFromBody(409, {
			code: 409,
			message: 'Streams are running',
			details: { streams: ['s1'] }
		});
		expect(err.kind).toBe('conflict');
		expect(err.code).toBe(409);
		expect(err.details).toEqual({ streams: ['s1'] });
		expect(errorFromBody(401, { code: 401, message: 'token' }).kind).toBe('unauthorized');
	});

	it('reads field errors from the details of a Siesta error body', () => {
		const err = errorFromBody(422, {
			code: 422,
			message: 'Invalid settings',
			details: [{ type: 'value_error', loc: ['spark_master'], msg: 'use local[*]' }]
		});
		expect(err.fieldErrors).toEqual([
			{ loc: ['spark_master'], field: 'spark_master', message: 'use local[*]', type: 'value_error' }
		]);
		expect(
			errorFromBody(409, { code: 409, message: 'busy', details: { a: 1 } }).fieldErrors
		).toEqual([]);
	});

	it('uses the code of an error body that arrived with HTTP 200', () => {
		expect(errorFromBody(200, { code: 404, message: 'missing' }).kind).toBe('not_found');
	});

	it('reads FastAPI string details and non-JSON bodies', async () => {
		expect(errorFromBody(404, { detail: 'Not Found' }).message).toBe('Not Found');
		const err = await errorFromResponse(
			new Response('Internal Server Error', { status: 500, statusText: 'Internal Server Error' })
		);
		expect(err.kind).toBe('siesta');
		expect(err.message).toBe('Internal Server Error');
	});

	it('distinguishes aborts from network failures', () => {
		expect(errorFromThrown(new DOMException('x', 'AbortError')).kind).toBe('aborted');
		expect(errorFromThrown(new TypeError('fetch failed')).kind).toBe('network');
	});

	it('recognises error bodies only with code >= 400 and a message', () => {
		expect(isErrorBody({ code: 500, message: 'x' })).toBe(true);
		expect(isErrorBody({ code: 200, message: 'ok' })).toBe(false);
		expect(isErrorBody({ code: 500 })).toBe(false);
	});
});

describe('results', () => {
	it('classifies media types', () => {
		expect(mediaKind('application/json; charset=utf-8')).toBe('json');
		expect(mediaKind('text/csv')).toBe('csv');
		expect(mediaKind('image/png')).toBe('image');
		expect(mediaKind('text/html; charset=utf-8')).toBe('html');
		expect(mediaKind('application/octet-stream')).toBe('binary');
	});

	it('reads file names from Content-Disposition', () => {
		expect(filenameFromDisposition('attachment; filename="a b.csv"')).toBe('a b.csv');
		expect(filenameFromDisposition('attachment; filename=model.bpmn')).toBe('model.bpmn');
		expect(filenameFromDisposition("attachment; filename=x.png; filename*=UTF-8''%CE%B1.png")).toBe(
			'α.png'
		);
		expect(filenameFromDisposition(null)).toBeNull();
	});

	it('decodes CSV as a file', async () => {
		const res = new Response('a,b\n1,2\n', {
			headers: { 'Content-Type': 'text/csv; charset=utf-8' }
		});
		const result = await decodeResult(res);
		expect(result.kind).toBe('file');
		if (result.kind === 'file') expect(await result.blob.text()).toBe('a,b\n1,2\n');
	});
});

describe('compareApiVersion', () => {
	it('accepts the same major and refuses another', () => {
		expect(compareApiVersion('1.0.0', '1.0.0')).toBe('compatible');
		expect(compareApiVersion('1.3.2', '1.0.0')).toBe('compatible');
		expect(compareApiVersion('1.0.0', '1.2.0')).toBe('older-minor');
		expect(compareApiVersion('2.0.0', '1.0.0')).toBe('incompatible');
		expect(compareApiVersion('0.9.0', '1.0.0')).toBe('incompatible');
		expect(compareApiVersion(null, '1.0.0')).toBe('unknown');
	});
});
