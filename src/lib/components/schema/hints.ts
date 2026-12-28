/** Presentation hints for the fields of a JSON-schema form, by field path ("timestamps.mode"). */

export interface FieldHint {
	label?: string;
	/** Replaces the schema's description. */
	help?: string;
	placeholder?: string;
	/** Choices with labels, for an enum field. */
	options?: { value: string; label: string }[];
	/** Values offered while typing in a text field (e.g. the names of logs). */
	suggestions?: string[];
	/** Monospaced text, e.g. a pattern or a process tree. */
	mono?: boolean;
	/** A text area of this many rows instead of a one-line input. */
	rows?: number;
	/** Span the whole row of the grid. */
	wide?: boolean;
	/** Show the field only when this holds for the object it belongs to. */
	showIf?: (value: Record<string, unknown>) => boolean;
}

export type FieldHints = Record<string, FieldHint>;
