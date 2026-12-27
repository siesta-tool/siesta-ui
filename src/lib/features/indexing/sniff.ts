/**
 * What the browser can tell about a log file before it is uploaded: its format (the backend
 * goes by the extension) and the names of its fields, to suggest a field mapping.
 */
export type LogFormat = 'csv' | 'xes' | 'json';

export const MAPPING_KEYS = [
	'trace_id',
	'activity',
	'start_timestamp',
	'position',
	'attributes'
] as const;
export type MappingKey = (typeof MAPPING_KEYS)[number];
/** Each key's source columns: one, several (joined with the composite separator), or none. */
export type Mapping = Record<MappingKey, string[]>;

export const XES_DEFAULTS: Mapping = {
	trace_id: ['concept:name'],
	activity: ['concept:name'],
	start_timestamp: ['time:timestamp'],
	position: [],
	attributes: ['*']
};

export function formatOf(filename: string): LogFormat | null {
	const ext = filename.toLowerCase().split('.').pop();
	return ext === 'csv' || ext === 'xes' || ext === 'json' ? ext : null;
}

/** The header of a CSV file (Spark reads it with "," and '"'). */
export function csvHeader(text: string): string[] {
	const line = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
	const cols: string[] = [];
	let field = '';
	let quoted = false;
	for (let i = 0; i < line.length; i++) {
		const ch = line[i];
		if (quoted) {
			if (ch === '"' && line[i + 1] === '"') {
				field += '"';
				i++;
			} else if (ch === '"') quoted = false;
			else field += ch;
		} else if (ch === '"') quoted = true;
		else if (ch === ',') {
			cols.push(field.trim());
			field = '';
		} else field += ch;
	}
	cols.push(field.trim());
	return cols.filter(Boolean);
}

/** The keys of the first events of a JSON array or JSON Lines file (the start of it). */
export function jsonKeys(text: string): string[] {
	const keys = new Set<string>();
	const add = (v: unknown) => {
		if (v && typeof v === 'object' && !Array.isArray(v)) Object.keys(v).forEach((k) => keys.add(k));
	};
	const t = text.replace(/^\uFEFF/, '').trimStart();
	if (t.startsWith('[')) {
		// Objects of the array, as far as the text goes: parse each complete top-level object.
		let depth = 0;
		let start = -1;
		let inString = false;
		for (let i = 1; i < t.length && keys.size < 200; i++) {
			const ch = t[i];
			if (inString) {
				if (ch === '\\') i++;
				else if (ch === '"') inString = false;
			} else if (ch === '"') inString = true;
			else if (ch === '{') {
				if (depth++ === 0) start = i;
			} else if (ch === '}' && --depth === 0 && start >= 0) {
				try {
					add(JSON.parse(t.slice(start, i + 1)));
				} catch {
					/* skip */
				}
				if (keys.size && i > 20000) break;
			}
		}
	} else {
		for (const line of t.split(/\r?\n/).slice(0, 50)) {
			try {
				add(JSON.parse(line));
			} catch {
				/* a partial last line */
			}
		}
	}
	return [...keys];
}

/** The attribute keys of the first events of an XES file. */
export function xesKeys(text: string): string[] {
	const keys = new Set<string>();
	const events = text.match(/<event\b[\s\S]*?<\/event>/g) ?? [];
	for (const ev of events.slice(0, 20)) {
		for (const m of ev.matchAll(/\bkey\s*=\s*"([^"]+)"/g)) keys.add(m[1]);
	}
	return [...keys];
}

const GUESSES: [MappingKey, RegExp][] = [
	['trace_id', /^(case|trace)([ _:-]?(id|concept:name))?$|^case:concept:name$|_id$|^id$/i],
	[
		'activity',
		/^(activity|event|action|task|step|concept:name|activity[ _]?name|event[ _]?name|status)$/i
	],
	['start_timestamp', /time|date|timestamp|^ts$/i],
	['position', /^(position|pos|seq|sequence|index|order)$/i]
];

/** A first guess of the mapping from column names. */
export function suggestMapping(format: LogFormat, columns: string[]): Mapping {
	if (format === 'xes') return structuredClone(XES_DEFAULTS);
	const mapping: Mapping = {
		trace_id: [],
		activity: [],
		start_timestamp: [],
		position: [],
		attributes: []
	};
	const used = new Set<string>();
	for (const [key, re] of GUESSES) {
		const col = columns.find((c) => !used.has(c) && re.test(c));
		if (col) {
			mapping[key] = [col];
			used.add(col);
		}
	}
	mapping.attributes = columns.filter((c) => !used.has(c));
	return mapping;
}

/** Read the start of a file and work out its format and fields. */
export async function sniffFile(
	file: File
): Promise<{ format: LogFormat | null; columns: string[] }> {
	const format = formatOf(file.name);
	if (!format) return { format, columns: [] };
	const text = await file.slice(0, 512 * 1024).text();
	const columns =
		format === 'csv' ? csvHeader(text) : format === 'json' ? jsonKeys(text) : xesKeys(text);
	return { format, columns };
}

/** The request's field_mappings entry of a mapping: single columns as strings, empty keys left out. */
export function mappingToRequest(m: Mapping): Record<string, string | string[]> {
	const out: Record<string, string | string[]> = {};
	for (const key of MAPPING_KEYS) {
		const cols = m[key].filter(Boolean);
		if (!cols.length) continue;
		out[key] = key === 'attributes' || cols.length > 1 ? cols : cols[0];
	}
	return out;
}

/** What is missing before a mapping can be used. */
export function mappingProblems(m: Mapping): string[] {
	return (['trace_id', 'activity', 'start_timestamp'] as const)
		.filter((k) => !m[k].length)
		.map((k) => `Choose the ${k.replace('_', ' ')} column`);
}
