<script lang="ts">
	import {
		alertCircle,
		banOutline,
		checkmarkCircle,
		hourglassOutline,
		pauseCircleOutline,
		syncOutline
	} from 'ionicons/icons';
	import type { TaskState } from '#lib/stores/tasks.svelte.js';

	let { state, cancelRequested = false }: { state: TaskState; cancelRequested?: boolean } =
		$props();

	const STYLES: Record<TaskState, { icon: string; tone: string; label: string }> = {
		queued: { icon: hourglassOutline, tone: 'medium', label: 'Queued' },
		running: { icon: syncOutline, tone: 'primary', label: 'Running' },
		completed: { icon: checkmarkCircle, tone: 'success', label: 'Completed' },
		failed: { icon: alertCircle, tone: 'danger', label: 'Failed' },
		cancelled: { icon: banOutline, tone: 'medium', label: 'Cancelled' },
		interrupted: { icon: pauseCircleOutline, tone: 'warning', label: 'Interrupted' }
	};

	const s = $derived(STYLES[state] ?? { icon: hourglassOutline, tone: 'medium', label: state });
</script>

<span class={['badge', `tone-${s.tone}`, { spin: state === 'running' }]}>
	<ion-icon icon={s.icon} aria-hidden="true"></ion-icon>
	{cancelRequested && (state === 'running' || state === 'queued') ? 'Cancelling' : s.label}
</span>

<style>
	.badge {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 2px 9px 2px 7px;
		border-radius: 999px;
		font-size: 0.75rem;
		font-weight: 600;
		white-space: nowrap;
		color: var(--tone);
		background: rgba(var(--tone-rgb), 0.12);
	}
	.badge ion-icon {
		font-size: 14px;
	}
	.spin ion-icon {
		animation: spin 1.4s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.tone-primary {
		--tone: var(--ion-color-primary);
		--tone-rgb: var(--ion-color-primary-rgb);
	}
	.tone-success {
		--tone: var(--ion-color-success);
		--tone-rgb: var(--ion-color-success-rgb);
	}
	.tone-danger {
		--tone: var(--ion-color-danger);
		--tone-rgb: var(--ion-color-danger-rgb);
	}
	.tone-warning {
		--tone: var(--ion-color-warning);
		--tone-rgb: var(--ion-color-warning-rgb);
	}
	.tone-medium {
		--tone: var(--ion-color-medium);
		--tone-rgb: var(--ion-color-medium-rgb);
	}
</style>
