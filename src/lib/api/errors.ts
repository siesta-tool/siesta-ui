/**
 * One error type for everything the API layer can fail with.
 *
 * Siesta answers failures with `{code, message, details?}`; a malformed request gets 422 with
 * FastAPI's `{detail: [...]}` instead. Both, plus network failures, aborted requests and an
 * incompatible backend, become an `ApiError`.
 */

export type ApiErrorKind =
	| 'siesta' // a Siesta error body ({code, message, details})
	| 'validation' // 422: the request was malformed; see fieldErrors
	| 'unauthorized' // 401: the admin token is missing or wrong
	| 'forbidden' // 403
	| 'not_found' // 404
	| 'conflict' // 409 outside /tasks/retrieve, e.g. /system/update while streams run
	| 'cancelled' // /tasks/retrieve 409: the task was cancelled or interrupted
	| 'gone' // /tasks/retrieve 410: the result was deleted
	| 'network' // the backend (or the UI's proxy) could not be reached
	| 'incompatible' // the backend's API major version differs from the UI's
	| 'aborted'; // the client gave up waiting (the task itself continues)

export interface FieldError {
	/** FastAPI's location, e.g. ["body", "field_mappings", "csv"]. */
	loc: (string | number)[];
	/** The location without its source ("body", "query", ...), dot-separated: "field_mappings.csv". */
	field: string;
	message: string;
	type?: string;
}

export interface ErrorBody {
	code: number;
	message: string;
	details?: unknown;
}

export class ApiError extends Error {
	readonly kind: ApiErrorKind;
	/** HTTP status; 0 when no response was received. */
	readonly status: number;
	/** The body's `code`, or the HTTP status. */
	readonly code: number;
	readonly details: unknown;
	readonly fieldErrors: FieldError[];
	/** Pid of the task the error belongs to, if any. */
	pid?: string;

	constructor(
		kind: ApiErrorKind,
		message: string,
		init: {
			status?: number;
			code?: number;
			details?: unknown;
			fieldErrors?: FieldError[];
			pid?: string;
		} = {}
	) {
		super(message);
		this.name = 'ApiError';
		this.kind = kind;
		this.status = init.status ?? 0;
		this.code = init.code ?? init.status ?? 0;
		this.details = init.details;
		this.fieldErrors = init.fieldErrors ?? [];
		this.pid = init.pid;
	}
}

export function isApiError(e: unknown): e is ApiError {
	return e instanceof ApiError;
}

/** Whether a JSON value is a Siesta error body. A task's 200 response can carry one. */
export function isErrorBody(value: unknown): value is ErrorBody {
	if (typeof value !== 'object' || value === null) return false;
	const v = value as Record<string, unknown>;
	return typeof v.code === 'number' && v.code >= 400 && typeof v.message === 'string';
}

function kindForStatus(status: number): ApiErrorKind {
	switch (status) {
		case 401:
			return 'unauthorized';
		case 403:
			return 'forbidden';
		case 404:
			return 'not_found';
		case 409:
			return 'conflict';
		case 410:
			return 'gone';
		case 422:
			return 'validation';
		case 502:
		case 503:
		case 504:
			return 'network';
		default:
			return 'siesta';
	}
}

function toFieldErrors(detail: unknown): FieldError[] {
	if (!Array.isArray(detail)) return [];
	return detail
		.filter((d): d is Record<string, unknown> => typeof d === 'object' && d !== null)
		.map((d) => {
			const loc = Array.isArray(d.loc) ? (d.loc as (string | number)[]) : [];
			const sources = ['body', 'query', 'path', 'header', 'cookie'];
			const rest = loc.length > 0 && sources.includes(String(loc[0])) ? loc.slice(1) : loc;
			return {
				loc,
				field: rest.join('.'),
				message: typeof d.msg === 'string' ? d.msg : 'Invalid value',
				type: typeof d.type === 'string' ? d.type : undefined
			};
		});
}

/** Build an ApiError from a status and an already parsed body (JSON, text or nothing). */
export function errorFromBody(status: number, body: unknown, statusText = ''): ApiError {
	if (isErrorBody(body)) {
		return new ApiError(kindForStatus(status === 200 ? body.code : status), body.message, {
			status,
			code: body.code,
			details: body.details,
			// Siesta's own errors may carry pydantic-style {loc, msg} entries (e.g. /system/update)
			fieldErrors: toFieldErrors(body.details)
		});
	}
	if (typeof body === 'object' && body !== null && 'detail' in body) {
		const detail: unknown = body.detail;
		const fieldErrors = toFieldErrors(detail);
		const message =
			typeof detail === 'string'
				? detail
				: fieldErrors.length
					? fieldErrors.map((f) => (f.field ? `${f.field}: ${f.message}` : f.message)).join('; ')
					: 'The request is invalid';
		return new ApiError(status === 422 ? 'validation' : kindForStatus(status), message, {
			status,
			details: detail,
			fieldErrors
		});
	}
	const text = typeof body === 'string' && body.trim() && body.length < 500 ? body.trim() : '';
	return new ApiError(kindForStatus(status), text || statusText || `HTTP ${status}`, { status });
}

/** Read a failed response's body and build an ApiError from it. */
export async function errorFromResponse(res: Response): Promise<ApiError> {
	let body: unknown = null;
	try {
		const text = await res.text();
		try {
			body = JSON.parse(text);
		} catch {
			body = text;
		}
	} catch {
		// The body could not be read; the status still says what happened.
	}
	const err = errorFromBody(res.status, body, res.statusText);
	err.pid ??= res.headers.get('X-Siesta-PID') ?? undefined;
	return err;
}

/** Turn whatever `fetch` threw into an ApiError. */
export function errorFromThrown(e: unknown): ApiError {
	if (e instanceof ApiError) return e;
	if (e instanceof DOMException && (e.name === 'AbortError' || e.name === 'TimeoutError')) {
		return new ApiError('aborted', 'The request was aborted');
	}
	if (e instanceof Error && e.name === 'AbortError') {
		return new ApiError('aborted', 'The request was aborted');
	}
	return new ApiError('network', 'The Siesta API could not be reached', {
		details: e instanceof Error ? e.message : e
	});
}
