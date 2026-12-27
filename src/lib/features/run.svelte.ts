/**
 * One task an operation page runs: submit, wait, and keep the outcome for the page to show.
 *
 *   const run = new TaskRun('mining_run');
 *   await run.start({ body });   // resolves to the result, or null on failure
 *   run.result / run.error / run.pid / run.busy
 *
 * The page shows the outcome itself, so the task is not announced by a toast; if the page is
 * left before the task finishes (`dispose`), the wait is dropped and the toast comes back.
 */
import {
	ApiError,
	errorFromThrown,
	runTask,
	submitTask,
	type TaskInput,
	type TaskOperationId,
	type TaskResultOf
} from '#lib/api/index.js';
import { tasks } from '#lib/stores/tasks.svelte.js';

export type RunPhase = 'idle' | 'submitting' | 'running' | 'done' | 'failed';

export class TaskRun<Id extends TaskOperationId> {
	readonly operation: Id;
	phase = $state<RunPhase>('idle');
	pid = $state<string | null>(null);
	/** When the current run was submitted (ms since epoch). */
	startedAt = $state<number | null>(null);
	finishedAt = $state<number | null>(null);
	result = $state.raw<TaskResultOf<Id> | null>(null);
	error = $state.raw<ApiError | null>(null);

	busy = $derived(this.phase === 'submitting' || this.phase === 'running');

	#abort: AbortController | null = null;
	#unwatch: (() => void) | null = null;

	constructor(operation: Id) {
		this.operation = operation;
	}

	/** Run the task; resolves to its result, or null if it failed or was superseded. */
	async start(input: TaskInput<Id>): Promise<TaskResultOf<Id> | null> {
		this.#release();
		const abort = new AbortController();
		this.#abort = abort;
		this.phase = 'submitting';
		this.pid = null;
		this.error = null;
		this.result = null;
		this.startedAt = Date.now();
		this.finishedAt = null;
		try {
			const task = await submitTask(this.operation, input, { signal: abort.signal });
			if (abort.signal.aborted) return null;
			this.pid = task.pid;
			this.#unwatch = tasks.watch(task.pid);
			this.phase = 'running';
			const result = await task.result({ signal: abort.signal });
			if (this.#abort !== abort) return null;
			this.result = result;
			this.phase = 'done';
			return result;
		} catch (e) {
			const err = errorFromThrown(e);
			if (this.#abort !== abort || err.kind === 'aborted') return null;
			err.pid ??= this.pid ?? undefined;
			this.error = err;
			this.phase = 'failed';
			return null;
		} finally {
			if (this.#abort === abort) {
				this.finishedAt = Date.now();
				// The outcome is on the page: the task stays watched (no toast), and the task list
				// catches up now rather than at its next poll.
				this.#unwatch = null;
				void tasks.refresh().catch(() => {});
			}
		}
	}

	/** Ask the backend to cancel the running task. */
	async cancel(): Promise<void> {
		if (this.pid && this.busy) await tasks.cancel(this.pid);
	}

	/** Forget the outcome (the task itself is not affected). */
	reset(): void {
		this.#release();
		this.phase = 'idle';
		this.pid = null;
		this.result = null;
		this.error = null;
		this.startedAt = null;
		this.finishedAt = null;
	}

	/** Stop waiting, e.g. when the page is left; the task keeps running on the backend. */
	dispose(): void {
		this.#release();
	}

	#release(): void {
		this.#abort?.abort();
		this.#abort = null;
		// A task left running is announced when it finishes after all.
		this.#unwatch?.();
		this.#unwatch = null;
	}
}

/** A field error of a 422, keyed by the request field it is about (first path segment). */
export function fieldErrorsOf(error: ApiError | null): Record<string, string> {
	const out: Record<string, string> = {};
	for (const f of error?.fieldErrors ?? []) {
		const key = f.field.split('.')[0] || f.field;
		out[key] = out[key] ? `${out[key]}; ${f.message}` : f.message;
	}
	return out;
}

/**
 * Run a task whose outcome the caller reports itself (a toast, a refreshed list): it is not
 * announced again when the task list sees it finish.
 */
export function runQuiet<Id extends TaskOperationId>(
	operation: Id,
	input: TaskInput<Id>
): Promise<TaskResultOf<Id>> {
	return runTask(operation, input, { onSubmitted: (t) => void tasks.watch(t.pid) }).finally(
		() => void tasks.refresh().catch(() => {})
	);
}
