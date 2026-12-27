/**
 * Repeatedly run an async function, waiting `interval()` ms after each run. Pauses while the
 * page is hidden and runs at once when it becomes visible again.
 */
export interface Poller {
	/** Run now (and reschedule from now). */
	now(): Promise<void>;
	stop(): void;
}

export function poll(fn: () => Promise<unknown>, interval: () => number): Poller {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	let running: Promise<void> | null = null;

	const schedule = () => {
		clearTimeout(timer);
		if (stopped || (typeof document !== 'undefined' && document.hidden)) return;
		timer = setTimeout(() => void run(), interval());
	};

	const run = (): Promise<void> => {
		if (running) return running;
		running = (async () => {
			try {
				await fn();
			} catch {
				// Errors are the function's concern; polling continues.
			} finally {
				running = null;
				schedule();
			}
		})();
		return running;
	};

	const onVisibility = () => {
		if (!document.hidden) void run();
	};
	if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

	void run();

	return {
		now: run,
		stop() {
			stopped = true;
			clearTimeout(timer);
			if (typeof document !== 'undefined')
				document.removeEventListener('visibilitychange', onVisibility);
		}
	};
}
