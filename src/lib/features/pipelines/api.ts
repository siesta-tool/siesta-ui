/** The pipelines endpoints that answer directly (everything but `run`, which is a task). */
import {
	API_BASE,
	ApiError,
	api,
	apiFetch,
	decodeResult,
	errorFromResponse,
	unwrap,
	type Schema,
	type TaskResult
} from '#lib/api/index.js';
import { Catalog, type PipelineSpec } from './model';

export type PipelineResponse = Schema<'PipelineResponse'>;
export type PipelineSummary = Schema<'PipelineSummary'>;
export type ValidationResult = Schema<'PipelineValidationResponse'>;
export type ValidationIssue = Schema<'ValidationIssue'>;
export type RunStatus = Schema<'PipelineRunResponse'>;
export type RunSummary = Schema<'PipelineRunSummary'>;
export type NodeRunState = Schema<'NodeRunState'>;
export type Alert = Schema<'PipelineAlert'>;
export type WatchdogStatus = Schema<'WatchdogStatusResponse'>;

type Body = Schema<'PipelineSpec'>;
const body = (spec: PipelineSpec) => spec as unknown as Body;

let catalogCache: Promise<Catalog> | null = null;

/** The operator catalog, once per session (it changes only with the backend's version). */
export function loadCatalog(): Promise<Catalog> {
	catalogCache ??= unwrap(api.GET('/pipelines/operators'))
		.then((r) => new Catalog(r))
		.catch((e: unknown) => {
			catalogCache = null;
			throw e;
		});
	return catalogCache;
}

export const pipelinesApi = {
	list: () => unwrap(api.GET('/pipelines/list')),
	inspect: (pipeline_id: string) =>
		unwrap(api.GET('/pipelines/inspect', { params: { query: { pipeline_id } } })),
	validate: (spec: PipelineSpec, pipeline_id?: string | null, signal?: AbortSignal) =>
		unwrap(
			api.POST('/pipelines/validate', {
				params: { query: pipeline_id ? { pipeline_id } : {} },
				body: body(spec),
				signal
			})
		),
	create: (spec: PipelineSpec) => unwrap(api.POST('/pipelines/create', { body: body(spec) })),
	update: (pipeline_id: string, version: number, spec: PipelineSpec) =>
		unwrap(
			api.PUT('/pipelines/update', {
				params: { query: { pipeline_id, version } },
				body: body(spec)
			})
		),
	setEnabled: (pipeline_id: string, enabled: boolean) =>
		unwrap(api.POST('/pipelines/set_enabled', { params: { query: { pipeline_id, enabled } } })),
	remove: (pipeline_id: string) =>
		unwrap(api.DELETE('/pipelines/delete', { params: { query: { pipeline_id } } })),
	runs: (pipeline_id?: string) =>
		unwrap(api.GET('/pipelines/runs', { params: { query: pipeline_id ? { pipeline_id } : {} } })),
	runStatus: (pid: string) =>
		unwrap(api.GET('/pipelines/run_status', { params: { query: { pid } } })),
	alerts: (query: { pipeline_id?: string; state?: string } = {}) =>
		unwrap(api.GET('/pipelines/alerts', { params: { query } })),
	acknowledge: (alert_id: string) =>
		unwrap(api.POST('/pipelines/acknowledge_alert', { params: { query: { alert_id } } })),
	watchdog: () => unwrap(api.GET('/pipelines/watchdog'))
};

/**
 * An output of a node of a run: a table as JSON rows, a JSON result, or a file (a model as its
 * native file, PNG or HTML, by `file` index).
 */
export async function fetchOutput(
	pid: string,
	node: string,
	port: string,
	options: { file?: number; asJson?: boolean } = {}
): Promise<TaskResult<unknown>> {
	const q = new URLSearchParams({ pid, node, port });
	if (options.file) q.set('file', String(options.file));
	if (options.asJson) q.set('as_json', 'true');
	const res = await apiFetch(`${API_BASE}/pipelines/output?${q}`);
	if (!res.ok) throw await errorFromResponse(res);
	return decodeResult(res);
}

/** Whether an error means the backend has no pipelines module (an older API). */
export const missingModule = (e: unknown) => e instanceof ApiError && e.kind === 'not_found';
