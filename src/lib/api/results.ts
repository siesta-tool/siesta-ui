/**
 * Decoding of task results by content type. Most results are JSON; some analyser endpoints
 * return files (CSV, PNG, HTML, process-model files).
 */
import { errorFromBody, isErrorBody } from './errors';

export type ResultMediaKind = 'json' | 'csv' | 'image' | 'html' | 'text' | 'binary';

export interface JsonResult<T> {
	kind: 'json';
	data: T;
	mediaType: string;
}

export interface FileResult {
	kind: 'file';
	blob: Blob;
	mediaType: string;
	/** From Content-Disposition, if the server named the file. */
	filename: string | null;
}

export type TaskResult<T> = JsonResult<T> | FileResult;

export function mediaKind(mediaType: string): ResultMediaKind {
	const mt = mediaType.split(';')[0].trim().toLowerCase();
	if (mt === 'application/json' || mt.endsWith('+json')) return 'json';
	if (mt === 'text/csv') return 'csv';
	if (mt.startsWith('image/')) return 'image';
	if (mt === 'text/html') return 'html';
	if (mt.startsWith('text/') || mt.endsWith('+xml') || mt === 'application/xml') return 'text';
	return 'binary';
}

/** The file name of a Content-Disposition header (RFC 6266), preferring `filename*`. */
export function filenameFromDisposition(header: string | null): string | null {
	if (!header) return null;
	const star = /filename\*\s*=\s*(?:[\w-]+)''([^;]+)/i.exec(header);
	if (star) {
		try {
			return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
		} catch {
			// Fall back to the plain filename parameter.
		}
	}
	const plain = /filename\s*=\s*("((?:[^"\\]|\\.)*)"|[^;]+)/i.exec(header);
	if (!plain) return null;
	return (plain[2] !== undefined ? plain[2].replace(/\\(.)/g, '$1') : plain[1]).trim() || null;
}

/**
 * Decode a successful (2xx) result response. A JSON body that is a Siesta error body is thrown
 * as an ApiError: with `Prefer: respond-async` that does not happen, but it is checked anyway.
 */
export async function decodeResult<T>(res: Response): Promise<TaskResult<T>> {
	const mediaType = res.headers.get('Content-Type') ?? 'application/octet-stream';
	if (mediaKind(mediaType) === 'json') {
		const data: unknown = await res.json();
		if (isErrorBody(data)) throw errorFromBody(res.status, data);
		return { kind: 'json', data: data as T, mediaType };
	}
	return {
		kind: 'file',
		blob: await res.blob(),
		mediaType,
		filename: filenameFromDisposition(res.headers.get('Content-Disposition'))
	};
}

/** Offer a file result (or any blob) for download. Browser only. */
export function downloadBlob(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
