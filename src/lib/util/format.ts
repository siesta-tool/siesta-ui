/** Formatting of times, durations and numbers for display. */

/** Parse an API timestamp: ISO 8601 (UTC, possibly without a zone) or Unix epoch seconds. */
export function parseTime(value: string | number | null | undefined): Date | null {
	if (value === null || value === undefined || value === '') return null;
	if (typeof value === 'number') return new Date(value * 1000);
	const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`;
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? null : d;
}

/** A duration in seconds, e.g. "850 ms", "12.3 s", "4m 05s", "2h 03m", "3d 4h". */
export function formatDuration(seconds: number | null | undefined): string {
	if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '–';
	if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
	if (seconds < 60) return `${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} s`;
	const s = Math.round(seconds);
	const pad = (n: number) => String(n).padStart(2, '0');
	if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
	if (s < 86400) return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`;
	return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}

/** Seconds between two timestamps, or until now if the end is missing. */
export function secondsBetween(
	start: string | null | undefined,
	end?: string | null,
	now = Date.now()
): number | null {
	const a = parseTime(start);
	if (!a) return null;
	const b = parseTime(end ?? null);
	return ((b ? b.getTime() : now) - a.getTime()) / 1000;
}

/**
 * The UI is in English, so dates and numbers are too, whatever the browser's language: a
 * Greek-language browser would otherwise show Greek month names next to English labels.
 */
export const LOCALE = 'en-US';

const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto', style: 'short' });

/** "just now", "5 min. ago", "3 hr. ago", or a date for older times. */
export function relativeTime(value: string | number | null | undefined, now = Date.now()): string {
	const d = parseTime(value);
	if (!d) return '–';
	const diff = (d.getTime() - now) / 1000;
	const abs = Math.abs(diff);
	if (abs < 10) return 'just now';
	if (abs < 60) return rtf.format(Math.round(diff), 'second');
	if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
	if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
	if (abs < 7 * 86400) return rtf.format(Math.round(diff / 86400), 'day');
	return formatDateTime(d);
}

const dtf = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });
const hm = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });

export function formatDateTime(value: Date | string | number | null | undefined): string {
	const d = value instanceof Date ? value : parseTime(value);
	return d ? dtf.format(d) : '–';
}

/** Time of day only, e.g. "07:00 PM". */
export const formatTime = (d: Date): string => hm.format(d);

const nf = new Intl.NumberFormat(LOCALE);
const decimal = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 4 });
const compact = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 });

export function formatNumber(
	n: number | null | undefined,
	opts: { compact?: boolean } = {}
): string {
	if (n === null || n === undefined || !Number.isFinite(n)) return '–';
	return opts.compact && Math.abs(n) >= 10_000 ? compact.format(n) : nf.format(n);
}

/** A number as read in a table: integers whole, other numbers to at most 4 decimals. */
export const formatValue = (n: number): string =>
	Number.isInteger(n) ? nf.format(n) : decimal.format(n);

export function formatPercent(fraction: number | null | undefined, digits = 1): string {
	if (fraction === null || fraction === undefined || !Number.isFinite(fraction)) return '–';
	return `${(fraction * 100).toFixed(digits)}%`;
}
