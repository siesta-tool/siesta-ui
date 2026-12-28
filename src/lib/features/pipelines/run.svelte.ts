/**
 * A pipeline run shown on the canvas: one started from the editor (as a task), or an earlier
 * one opened by its pid. While it is active, its status is polled to animate the nodes.
 */
import type { Schema } from '#lib/api/index.js';
import { TaskRun } from '#lib/features/run.svelte.js';
import { poll, type Poller } from '#lib/util/poll.js';
import { pipelinesApi, type RunStatus } from './api';
import type { PipelineSpec } from './model';

const ACTIVE = new Set(['queued', 'running']);

export class PipelineRunView {
	readonly task = new TaskRun('pipelines_run');
	status = $state.raw<RunStatus | null>(null);
	/** The pid of the run shown, started here or opened. */
	pid = $state<string | null>(null);
	/** Whether the run shown is a try-out of an unsaved definition. */
	adhoc = $state(false);
	loadError = $state<string | null>(null);

	active = $derived(this.task.busy || (this.status !== null && ACTIVE.has(this.status.state)));

	#poller: Poller | null = null;

	/** Run a stored pipeline, or a definition as it is. Resolves when the run is over. */
	async start(target: { pipelineId: string } | { spec: PipelineSpec }): Promise<void> {
		this.#stop();
		this.status = null;
		this.loadError = null;
		this.adhoc = 'spec' in target;
		const body = (
			'spec' in target ? { spec: target.spec } : { pipeline_id: target.pipelineId }
		) as Schema<'RunRequest'>;
		this.pid = null;
		this.#watch();
		const result = await this.task.start({ body });
		this.pid = this.task.pid;
		if (result?.kind === 'json') this.status = result.data;
		await this.#refresh(); // the final record, also after a failure
		this.#stop();
	}

	/** Show an earlier run. */
	async open(pid: string): Promise<void> {
		this.#stop();
		this.task.reset();
		this.pid = pid;
		this.adhoc = false;
		this.status = null;
		this.loadError = null;
		try {
			this.status = await pipelinesApi.runStatus(pid);
			if (ACTIVE.has(this.status.state)) this.#watch();
		} catch (e) {
			this.loadError = e instanceof Error ? e.message : String(e);
		}
	}

	close(): void {
		this.#stop();
		this.task.reset();
		this.status = null;
		this.pid = null;
		this.loadError = null;
	}

	async cancel(): Promise<void> {
		await this.task.cancel();
	}

	dispose(): void {
		this.#stop();
		this.task.dispose();
	}

	#watch(): void {
		this.#poller ??= poll(
			async () => {
				await this.#refresh();
				if (!this.task.busy && this.status && !ACTIVE.has(this.status.state)) this.#stop();
			},
			() => 1000
		);
	}

	async #refresh(): Promise<void> {
		const pid = this.task.pid ?? this.pid;
		if (!pid) return;
		this.pid = pid;
		try {
			this.status = await pipelinesApi.runStatus(pid);
		} catch {
			// The run record appears once the run has started.
		}
	}

	#stop(): void {
		this.#poller?.stop();
		this.#poller = null;
	}
}
