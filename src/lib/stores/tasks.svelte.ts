/**
 * All tasks of the backend (from /tasks/list), refreshed every 3 s while any is active and every
 * 15 s otherwise. Tasks submitted from this tab are announced when they finish, unless a page is
 * already showing their result.
 */
import { api, unwrap } from '#lib/api/client.js';
import { cancelTask, onTaskSubmitted, type TaskSubmission } from '#lib/api/tasks.js';
import type { Schema } from '#lib/api/index.js';
import { endpointLabel } from '#lib/util/operations.js';
import { poll, type Poller } from '#lib/util/poll.js';
import { notify } from './notify';

export type TaskRecord = Schema<'TaskRecord'>;
export type TaskState = TaskRecord['state'];

export const ACTIVE_STATES: TaskState[] = ['queued', 'running'];
export const isActive = (t: Pick<TaskRecord, 'state'>) => ACTIVE_STATES.includes(t.state);

class Tasks {
	list = $state<TaskRecord[]>([]);
	loaded = $state(false);
	error = $state<string | null>(null);
	/** Tasks submitted from this tab, by pid. */
	submitted = $state<Record<string, TaskSubmission>>({});

	active = $derived(this.list.filter(isActive));

	#watched = new Set<string>();
	#poller: Poller | null = null;

	start(): void {
		if (this.#poller) return;
		onTaskSubmitted((s) => {
			this.submitted[s.pid] = s;
			void this.#poller?.now();
		});
		this.#poller = poll(
			() => this.refresh(),
			() => (this.active.length > 0 ? 3_000 : 15_000)
		);
	}

	async refresh(): Promise<void> {
		try {
			const res = await unwrap(api.GET('/tasks/list'));
			const before = new Map(this.list.map((t) => [t.pid, t.state]));
			this.list = res.tasks;
			this.loaded = true;
			this.error = null;
			for (const t of res.tasks) {
				const was = before.get(t.pid);
				if (was && ACTIVE_STATES.includes(was) && !isActive(t)) this.#finished(t);
			}
		} catch (e) {
			this.error = e instanceof Error ? e.message : String(e);
			throw e;
		}
	}

	get(pid: string): TaskRecord | undefined {
		return this.list.find((t) => t.pid === pid);
	}

	/** A page shows this task's result itself: do not announce it. Returns an unwatch. */
	watch(pid: string): () => void {
		this.#watched.add(pid);
		return () => this.#watched.delete(pid);
	}

	async cancel(pid: string): Promise<void> {
		try {
			await cancelTask(pid);
			notify.info(`Cancellation requested for task ${pid}`);
		} catch (e) {
			notify.error(e, 'Cancel failed');
		} finally {
			void this.#poller?.now();
		}
	}

	#finished(t: TaskRecord): void {
		if (!this.submitted[t.pid] || this.#watched.has(t.pid)) return;
		const name = endpointLabel(t.endpoint);
		const link = { text: 'Open', href: `/tasks/${encodeURIComponent(t.pid)}` };
		if (t.state === 'completed') notify.success(`${name} finished`, link);
		else if (t.state === 'failed')
			notify.error(new Error(`${name} failed${t.error ? `: ${t.error}` : ''}`));
		else notify.warning(`${name} was ${t.state}`, link);
	}
}

export const tasks = new Tasks();
