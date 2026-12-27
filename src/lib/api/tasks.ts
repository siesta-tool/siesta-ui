/**
 * Task endpoints, the way the contract asks clients to call them.
 *
 * A task endpoint is sent `Prefer: respond-async` and answers 202 at once, with the pid
 * (X-Siesta-PID and body) and a Location (`/tasks/retrieve?pid=...`). The result is fetched from
 * `Location&wait=true`, which answers with the result's real status and content type, or 202 if
 * the task is still running. Without the header, failures would arrive as HTTP 200 with an error
 * body; the UI never depends on that.
 *
 *   const result = await runTask('mining_run', { body: { log_name: 'orders' } });
 *   if (result.kind === 'json') result.data.mined;
 *
 * Abandoning the wait (an AbortSignal, leaving a page) does not stop the task: it keeps running
 * and its result stays available from /tasks/retrieve until the task is deleted.
 */
import { API_BASE, PID_HEADER, api, apiFetch, unwrap } from './client';
import { ApiError, errorFromResponse, errorFromThrown } from './errors';
import { TASK_OPERATIONS, type TaskOperationId, type TaskSuccess } from './meta';
import { decodeResult, type TaskResult } from './results';
import type { operations } from './schema';
import { toText } from '../util/text';

export type { TaskOperationId, TaskSuccess };

type Op<Id extends TaskOperationId> = operations[Id];

type JsonBodyOf<O> = O extends { requestBody: { content: { 'application/json': infer B } } }
	? B
	: never;
type FormBodyOf<O> = O extends { requestBody: { content: { 'multipart/form-data': infer B } } }
	? B
	: never;
type QueryOf<O> = O extends { parameters: { query?: infer Q } } ? Exclude<Q, undefined> : never;

/** The request of a task operation: its JSON body, its query parameters, or its form fields. */
export type TaskInput<Id extends TaskOperationId> = ([JsonBodyOf<Op<Id>>] extends [never]
	? unknown
	: { body: JsonBodyOf<Op<Id>> }) &
	([QueryOf<Op<Id>>] extends [never] ? unknown : { query: QueryOf<Op<Id>> }) &
	([FormBodyOf<Op<Id>>] extends [never]
		? unknown
		: { form: { [K in keyof FormBodyOf<Op<Id>>]: FormBodyOf<Op<Id>>[K] | Blob } });

export type TaskResultOf<Id extends TaskOperationId> = TaskResult<TaskSuccess[Id]>;

export interface SubmittedTask<Id extends TaskOperationId> {
	operation: Id;
	pid: string;
	/** URL of the result, relative to the API root. */
	location: string;
	/** Wait for the result. Can be called again after an abort. */
	result(options?: { signal?: AbortSignal }): Promise<TaskResultOf<Id>>;
}

export interface TaskSubmission {
	operation: TaskOperationId;
	pid: string;
	location: string;
	/** The request, as sent (form files by their name). */
	params: Record<string, unknown>;
	submittedAt: string;
}

const submissionListeners = new Set<(s: TaskSubmission) => void>();

/** Listen to the tasks this tab submits (the running-tasks panel does). */
export function onTaskSubmitted(listener: (s: TaskSubmission) => void): () => void {
	submissionListeners.add(listener);
	return () => submissionListeners.delete(listener);
}

/** Delay before retrying a result that is not ready, and the most a backoff grows to. */
const STILL_RUNNING_DELAY = 1000;
const MAX_BACKOFF = 10_000;

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(new ApiError('aborted', 'The request was aborted'));
		const timer = setTimeout(() => {
			signal?.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(new ApiError('aborted', 'The request was aborted'));
		};
		signal?.addEventListener('abort', onAbort, { once: true });
	});
}

function queryString(query: Record<string, unknown> | undefined): string {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(query ?? {})) {
		if (value === undefined || value === null) continue;
		for (const v of Array.isArray(value) ? value : [value]) params.append(key, String(v));
	}
	const s = params.toString();
	return s ? `?${s}` : '';
}

function toFormData(fields: Record<string, unknown>): FormData {
	const form = new FormData();
	for (const [key, value] of Object.entries(fields)) {
		if (value === undefined || value === null) continue;
		form.append(key, value instanceof Blob ? value : toText(value));
	}
	return form;
}

function describeParams(input: Record<string, unknown>): Record<string, unknown> {
	const params: Record<string, unknown> = {};
	for (const part of ['query', 'body', 'form'] as const) {
		const value = input[part];
		if (typeof value !== 'object' || value === null) continue;
		for (const [k, v] of Object.entries(value)) {
			params[k] = v instanceof File ? v.name : v instanceof Blob ? '(file)' : v;
		}
	}
	return params;
}

/** The URL to wait for a result at: the Location, under the API root, with wait=true. */
export function waitUrl(location: string): string {
	const url = new URL(location, 'http://siesta.invalid');
	url.searchParams.set('wait', 'true');
	return `${API_BASE}${url.pathname}${url.search}`;
}

function retrieveLocation(pid: string): string {
	return `/tasks/retrieve?pid=${encodeURIComponent(pid)}`;
}

/** Submit a task and return its pid at once, without waiting for the result. */
export async function submitTask<Id extends TaskOperationId>(
	operation: Id,
	input: TaskInput<Id>,
	options: { signal?: AbortSignal } = {}
): Promise<SubmittedTask<Id>> {
	const op = TASK_OPERATIONS[operation];
	const parts = input as {
		body?: unknown;
		query?: Record<string, unknown>;
		form?: Record<string, unknown>;
	};

	const headers = new Headers({ Prefer: 'respond-async' });
	let body: BodyInit | undefined;
	if (parts.body !== undefined) {
		headers.set('Content-Type', 'application/json');
		body = JSON.stringify(parts.body);
	} else if (parts.form !== undefined) {
		body = toFormData(parts.form);
	}

	const res = await apiFetch(`${API_BASE}${op.path}${queryString(parts.query)}`, {
		method: op.method,
		headers,
		body,
		signal: options.signal
	});

	let pid = res.headers.get(PID_HEADER) ?? '';
	let direct: Promise<TaskResultOf<Id>> | null = null;
	let location: string;

	if (res.status === 202) {
		const accepted = (await res.json().catch(() => null)) as { pid?: string } | null;
		pid ||= accepted?.pid ?? '';
		location = res.headers.get('Location') ?? retrieveLocation(pid);
	} else if (res.ok) {
		// A backend that ignored the preference: the result follows on this response.
		location = retrieveLocation(pid);
		direct = decodeResult<TaskSuccess[Id]>(res).catch((e: unknown) => {
			const err = errorFromThrown(e);
			err.pid ??= pid;
			throw err;
		});
	} else {
		throw await errorFromResponse(res);
	}

	const submission: TaskSubmission = {
		operation,
		pid,
		location,
		params: describeParams(parts),
		submittedAt: new Date().toISOString()
	};
	for (const l of submissionListeners) l(submission);

	return {
		operation,
		pid,
		location,
		result: ({ signal } = {}) => direct ?? awaitResult<TaskSuccess[Id]>(location, { signal, pid })
	};
}

/**
 * Wait for the result at a Location. Retries while the task runs (202) and while the backend or
 * the proxy cannot be reached, with backoff, until the result arrives or the signal aborts.
 */
export async function awaitResult<T>(
	location: string,
	options: { signal?: AbortSignal; pid?: string } = {}
): Promise<TaskResult<T>> {
	const { signal, pid } = options;
	const url = waitUrl(location);
	let backoff = 500;

	for (;;) {
		let res: Response;
		try {
			res = await apiFetch(url, { signal });
		} catch (e) {
			const err = errorFromThrown(e);
			if (err.kind !== 'network') throw err;
			await sleep(backoff, signal);
			backoff = Math.min(backoff * 2, MAX_BACKOFF);
			continue;
		}

		if (res.status === 202) {
			await res.body?.cancel();
			backoff = 500;
			await sleep(STILL_RUNNING_DELAY, signal);
			continue;
		}
		if (res.status === 502 || res.status === 503 || res.status === 504) {
			await res.body?.cancel();
			await sleep(backoff, signal);
			backoff = Math.min(backoff * 2, MAX_BACKOFF);
			continue;
		}

		try {
			if (res.ok) return await decodeResult<T>(res);
			throw await errorFromResponse(res);
		} catch (e) {
			let err = errorFromThrown(e);
			if (err.status === 409) {
				err = new ApiError('cancelled', err.message, {
					status: 409,
					code: err.code,
					details: err.details
				});
			}
			err.pid ??= pid;
			throw err;
		}
	}
}

/** Run a task to completion: submit it, then wait for its result. */
export async function runTask<Id extends TaskOperationId>(
	operation: Id,
	input: TaskInput<Id>,
	options: { signal?: AbortSignal; onSubmitted?: (task: SubmittedTask<Id>) => void } = {}
): Promise<TaskResultOf<Id>> {
	const task = await submitTask(operation, input, { signal: options.signal });
	options.onSubmitted?.(task);
	return task.result({ signal: options.signal });
}

/**
 * The stored result of any task, by pid. Resolves to null while the task is still queued or
 * running; throws `cancelled` (409), `gone` (410) or `not_found` (404) otherwise.
 */
export async function retrieveResult(
	pid: string,
	options: { signal?: AbortSignal } = {}
): Promise<TaskResult<unknown> | null> {
	const res = await apiFetch(`${API_BASE}${retrieveLocation(pid)}`, { signal: options.signal });
	if (res.status === 202) {
		await res.body?.cancel();
		return null;
	}
	try {
		if (res.ok) return await decodeResult<unknown>(res);
		throw await errorFromResponse(res);
	} catch (e) {
		let err = errorFromThrown(e);
		if (err.status === 409)
			err = new ApiError('cancelled', err.message, { status: 409, code: err.code });
		err.pid ??= pid;
		throw err;
	}
}

/** Ask the backend to cancel a task. */
export function cancelTask(pid: string) {
	return unwrap(api.POST('/tasks/cancel', { params: { query: { pid } } }));
}
