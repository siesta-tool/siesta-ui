/** Presentation hints for generated form fields: what the contract only says in prose. */
import type { RawValues } from './values';

export interface Option {
	value: string;
	label: string;
}

export interface FieldHint {
	label?: string;
	/** Choices for a string field whose allowed values the contract lists only in its description. */
	options?: Option[];
	placeholder?: string;
	/** Replaces the contract's description. */
	help?: string;
	/** Show the field only when this holds. */
	showIf?: (values: RawValues) => boolean;
	/** Span the whole row. */
	wide?: boolean;
}

export type FieldHints = Record<string, FieldHint>;

export const opts = (...values: (string | [string, string])[]): Option[] =>
	values.map((v) => (Array.isArray(v) ? { value: v[0], label: v[1] } : { value: v, label: v }));

/** Fields every operation page sets itself, from the log context. */
export const CONTEXT_FIELDS = ['log_name', 'storage_namespace'];

/** Fields that never appear in the UI's forms. */
export const NEVER_SHOWN = ['method', 'log_path', 'output_path'];
