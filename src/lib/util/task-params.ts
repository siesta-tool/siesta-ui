/**
 * A task's parameters, as /tasks/list records them: by the endpoint's argument names. Query and
 * form parameters are flat (`{log_name, ...}`); a JSON body sits under its argument
 * (`{index_config: {log_name, ...}}`). These helpers read both shapes.
 */
type Params = Record<string, unknown>;

const isPlainObject = (v: unknown): v is Params =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

/** The parameters with JSON bodies opened up one level: `{log_name, lookback, ...}`. */
export function flatParams(params: Params | null | undefined): Params {
	const flat: Params = {};
	for (const [k, v] of Object.entries(params ?? {})) {
		if (isPlainObject(v)) Object.assign(flat, v);
		else flat[k] = v;
	}
	return flat;
}

/** The log a task works on, if it names one. */
export function taskLog(params: Params | null | undefined): string | null {
	const v = flatParams(params).log_name;
	return typeof v === 'string' && v ? v : null;
}

/** The storage namespace of a task, if it names one. */
export function taskNamespace(params: Params | null | undefined): string | null {
	const v = flatParams(params).storage_namespace;
	return typeof v === 'string' && v ? v : null;
}
