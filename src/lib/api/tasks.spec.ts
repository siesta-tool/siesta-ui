import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onConnection } from './client';
import { ApiError } from './errors';
import {
	awaitResult,
	onTaskSubmitted,
	retrieveResult,
	runTask,
	submitTask,
	waitUrl
} from './tasks';

type Handler = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'Content-Type': 'application/json', 'X-Siesta-API-Version': '1.0.0', ...headers }
	});

const accepted = (pid: string) =>
	json({ code: 202, message: `Task ${pid} accepted.`, pid }, 202, {
		'X-Siesta-PID': pid,
		Location: `/tasks/retrieve?pid=${pid}`
	});

let calls: { url: string; init: RequestInit | undefined }[];

function mockFetch(...handlers: Handler[]) {
	calls = [];
	let i = 0;
	vi.stubGlobal(
		'fetch',
		vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			calls.push({ url, init });
			const handler = handlers[Math.min(i++, handlers.length - 1)];
			return Promise.resolve(handler(url, init));
		})
	);
}

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 }));
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('submitTask', () => {
	it('sends Prefer: respond-async and returns the pid and location of a 202', async () => {
		mockFetch(() => accepted('p1'));
		const seen: string[] = [];
		const off = onTaskSubmitted((s) =>
			seen.push(`${s.operation}:${s.pid}:${String(s.params.log_name)}`)
		);

		const task = await submitTask('mining_run', { body: { log_name: 'orders' } });
		off();

		expect(task.pid).toBe('p1');
		expect(task.location).toBe('/tasks/retrieve?pid=p1');
		expect(calls[0].url).toBe('/api/mining/run');
		const headers = new Headers(calls[0].init?.headers);
		expect(headers.get('Prefer')).toBe('respond-async');
		expect(headers.get('Content-Type')).toBe('application/json');
		expect(calls[0].init?.method).toBe('POST');
		expect(JSON.parse(calls[0].init?.body as string)).toEqual({ log_name: 'orders' });
		expect(seen).toEqual(['mining_run:p1:orders']);
	});

	it('puts query parameters in the URL for GET and DELETE tasks', async () => {
		mockFetch(() => accepted('p2'));
		await submitTask('manager_log_metadata', {
			query: { log_name: 'orders', include_alphabet: true, storage_namespace: undefined }
		});
		expect(calls[0].url).toBe('/api/manager/log_metadata?log_name=orders&include_alphabet=true');
		expect(calls[0].init?.method).toBe('GET');
	});

	it('sends uploads as multipart form data', async () => {
		mockFetch(() => accepted('p3'));
		const file = new File(['a,b\n1,2\n'], 'orders.csv', { type: 'text/csv' });
		const seen: unknown[] = [];
		const off = onTaskSubmitted((s) => seen.push(s.params));
		await submitTask('indexing_upload', {
			form: { log_file: file, log_name: 'orders', clear_existing: true }
		});
		off();

		const body = calls[0].init?.body as FormData;
		expect(body).toBeInstanceOf(FormData);
		expect(body.get('log_name')).toBe('orders');
		expect(body.get('clear_existing')).toBe('true');
		expect((body.get('log_file') as File).name).toBe('orders.csv');
		expect(seen).toEqual([{ log_file: 'orders.csv', log_name: 'orders', clear_existing: true }]);
	});

	it('throws 422 validation errors with field errors', async () => {
		mockFetch(() =>
			json(
				{
					detail: [
						{
							loc: ['body', 'support_threshold'],
							msg: 'Input should be a valid number',
							type: 'float_parsing'
						}
					]
				},
				422
			)
		);
		const err = await submitTask('mining_run', { body: { support_threshold: 2 } }).catch(
			(e: unknown) => e
		);
		expect(err).toBeInstanceOf(ApiError);
		expect((err as ApiError).kind).toBe('validation');
		expect((err as ApiError).fieldErrors).toEqual([
			{
				loc: ['body', 'support_threshold'],
				field: 'support_threshold',
				message: 'Input should be a valid number',
				type: 'float_parsing'
			}
		]);
	});
});

describe('awaitResult', () => {
	it('waits on Location&wait=true and decodes a JSON result', async () => {
		mockFetch(
			() => accepted('p1'),
			() => json({ code: 200, time: 1.5, mined: [{ rule: 'response' }] })
		);
		const result = await runTask('mining_run', { body: { log_name: 'orders' } });
		expect(calls[1].url).toBe('/api/tasks/retrieve?pid=p1&wait=true');
		expect(result).toEqual({
			kind: 'json',
			data: { code: 200, time: 1.5, mined: [{ rule: 'response' }] },
			mediaType: 'application/json'
		});
	});

	it('retries while the task is still running (202) and while the proxy cannot reach it', async () => {
		mockFetch(
			() => accepted('p1'),
			() => json({ code: 202, message: 'running' }, 202),
			() => new Response('down', { status: 502, headers: { 'X-Siesta-UI-Proxy': 'unreachable' } }),
			() => Promise.reject(new TypeError('fetch failed')),
			() => json({ code: 200, total: 0, support: 0, detected: [], time: 0.1 })
		);
		const result = await runTask('querying_detection', {
			body: { log_name: 'orders', query: { pattern: 'a b' } }
		});
		expect(calls).toHaveLength(5);
		expect(result.kind).toBe('json');
	});

	it('returns files with their media type and name', async () => {
		mockFetch(
			() => accepted('p4'),
			() =>
				new Response(new Uint8Array([137, 80, 78, 71]), {
					status: 200,
					headers: {
						'Content-Type': 'image/png',
						'Content-Disposition': 'attachment; filename="orders_bpmn.png"'
					}
				})
		);
		const result = await runTask('analyser_bpmn', {
			body: { log_name: 'orders', output_format: 'png' }
		});
		expect(result.kind).toBe('file');
		if (result.kind !== 'file') return;
		expect(result.mediaType).toBe('image/png');
		expect(result.filename).toBe('orders_bpmn.png');
		expect(result.blob.size).toBe(4);
	});

	it('throws the Siesta error of a failed task, with its real status', async () => {
		mockFetch(
			() => accepted('p5'),
			() => json({ code: 404, message: "Log 'nope' does not exist" }, 404)
		);
		const err = (await runTask('mining_run', { body: { log_name: 'nope' } }).catch(
			(e: unknown) => e
		)) as ApiError;
		expect(err.kind).toBe('not_found');
		expect(err.message).toBe("Log 'nope' does not exist");
		expect(err.pid).toBe('p5');
	});

	it('treats a 200 that carries an error body as a failure', async () => {
		mockFetch(() => json({ code: 500, message: 'Spark failed' }, 200));
		const err = (await awaitResult('/tasks/retrieve?pid=p6').catch((e: unknown) => e)) as ApiError;
		expect(err.kind).toBe('siesta');
		expect(err.code).toBe(500);
	});

	it('maps 409 to cancelled and 410 to gone', async () => {
		mockFetch(() => json({ code: 409, message: 'Task p7 was cancelled' }, 409));
		expect(
			((await awaitResult('/tasks/retrieve?pid=p7').catch((e: unknown) => e)) as ApiError).kind
		).toBe('cancelled');
		mockFetch(() => json({ code: 410, message: 'deleted' }, 410));
		expect(
			((await awaitResult('/tasks/retrieve?pid=p7').catch((e: unknown) => e)) as ApiError).kind
		).toBe('gone');
	});

	it('stops waiting when aborted', async () => {
		mockFetch(() => json({ code: 202, message: 'running' }, 202));
		const controller = new AbortController();
		const wait = awaitResult('/tasks/retrieve?pid=p8', { signal: controller.signal });
		setTimeout(() => controller.abort(), 100);
		const err = (await wait.catch((e: unknown) => e)) as ApiError;
		expect(err.kind).toBe('aborted');
	});
});

describe('retrieveResult', () => {
	it('returns null while the task runs', async () => {
		mockFetch(() => json({ code: 202, message: 'running' }, 202));
		expect(await retrieveResult('p9')).toBeNull();
		expect(calls[0].url).toBe('/api/tasks/retrieve?pid=p9');
	});
});

describe('connection events', () => {
	it('reports the API version of every response, and unreachability', async () => {
		const events: string[] = [];
		const off = onConnection((e) =>
			events.push(e.type === 'reachable' ? `ok:${e.apiVersion}` : 'down')
		);
		mockFetch(
			() => accepted('p1'),
			() => Promise.reject(new TypeError('fetch failed')),
			() => json({ code: 200, message: 'ok', batch: 'b1' })
		);
		await runTask('indexing_upload', { form: { log_file: new Blob(['x']) } });
		off();
		expect(events).toEqual(['ok:1.0.0', 'down', 'ok:1.0.0']);
	});
});

describe('waitUrl', () => {
	it('keeps the pid and adds wait=true under the API root', () => {
		expect(waitUrl('/tasks/retrieve?pid=abc')).toBe('/api/tasks/retrieve?pid=abc&wait=true');
		expect(waitUrl('http://siesta-api:8000/tasks/retrieve?pid=abc&wait=false')).toBe(
			'/api/tasks/retrieve?pid=abc&wait=true'
		);
	});
});
