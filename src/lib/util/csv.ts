import { toText } from './text';

/** A small RFC 4180 CSV parser for previews of CSV results. */
export interface ParsedCsv {
	columns: string[];
	rows: Record<string, string>[];
	/** Whether rows beyond `maxRows` were left out. */
	truncated: boolean;
}

export function parseCsv(text: string, maxRows = 5000): ParsedCsv {
	const records: string[][] = [];
	let field = '';
	let record: string[] = [];
	let quoted = false;
	let truncated = false;

	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (quoted) {
			if (ch === '"') {
				if (text[i + 1] === '"') {
					field += '"';
					i++;
				} else quoted = false;
			} else field += ch;
			continue;
		}
		if (ch === '"') quoted = true;
		else if (ch === ',') {
			record.push(field);
			field = '';
		} else if (ch === '\n' || ch === '\r') {
			if (ch === '\r' && text[i + 1] === '\n') i++;
			record.push(field);
			field = '';
			records.push(record);
			record = [];
			if (records.length > maxRows) {
				truncated = true;
				break;
			}
		} else field += ch;
	}
	if (!truncated && (field !== '' || record.length)) {
		record.push(field);
		records.push(record);
	}

	const [header = [], ...body] = records;
	const columns = header.map((c, i) => c || `column_${i + 1}`);
	const rows = body
		.filter((r) => !(r.length === 1 && r[0] === ''))
		.slice(0, maxRows)
		.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i] ?? ''])));
	return { columns, rows, truncated };
}

/** Rows as RFC 4180 CSV, for client-side exports. */
export function toCsv(rows: Record<string, unknown>[], columns?: string[]): string {
	const cols = columns ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
	const cell = (v: unknown) => {
		const s = typeof v === 'object' && v !== null ? JSON.stringify(v) : toText(v, '');
		return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
	};
	return (
		[cols.map(cell).join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join(
			'\r\n'
		) + '\r\n'
	);
}
