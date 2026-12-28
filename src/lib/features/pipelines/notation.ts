/** Icons, names and short descriptions of the things on the canvas. */
import {
	alertCircleOutline,
	analyticsOutline,
	archiveOutline,
	flashOutline,
	gitMergeOutline,
	gitNetworkOutline,
	globeOutline,
	radioOutline,
	searchOutline,
	serverOutline,
	speedometerOutline,
	swapVerticalOutline,
	timeOutline
} from 'ionicons/icons';
import type { Category, Trigger, TriggerType } from './model';

export const CATEGORY_ORDER: Category[] = [
	'source',
	'query',
	'mining',
	'analyser',
	'condition',
	'sink'
];

export const CATEGORIES: Record<Category, { label: string; icon: string; about: string }> = {
	source: { label: 'Sources', icon: serverOutline, about: 'The stored log the methods read' },
	query: {
		label: 'Queries',
		icon: searchOutline,
		about: 'Pattern detection, statistics, exploration'
	},
	mining: { label: 'Mining', icon: gitNetworkOutline, about: 'Incremental Declare mining' },
	analyser: { label: 'Analyses', icon: analyticsOutline, about: 'The analyser methods and models' },
	condition: { label: 'Conditions', icon: alertCircleOutline, about: 'Gateways that raise alerts' },
	sink: { label: 'Sinks', icon: archiveOutline, about: 'Where results go' }
};

const OPERATOR_ICONS: Record<string, string> = {
	'condition.threshold': speedometerOutline,
	'condition.change': swapVerticalOutline,
	'sink.result': archiveOutline,
	'sink.webhook': globeOutline,
	'sink.kafka': radioOutline
};

export function operatorIcon(id: string, category: Category | undefined): string {
	return OPERATOR_ICONS[id] ?? (category ? CATEGORIES[category].icon : analyticsOutline);
}

export const TRIGGERS: Record<TriggerType, { label: string; icon: string; about: string }> = {
	schedule: { label: 'Schedule', icon: timeOutline, about: 'A cron expression or an interval' },
	data: { label: 'New events', icon: flashOutline, about: 'Events indexed into a log' },
	pipeline: {
		label: 'After a pipeline',
		icon: gitMergeOutline,
		about: 'Another pipeline finishing'
	}
};

function every(seconds: number): string {
	if (seconds % 86400 === 0) return `every ${seconds / 86400} d`;
	if (seconds % 3600 === 0) return `every ${seconds / 3600} h`;
	if (seconds % 60 === 0) return `every ${seconds / 60} min`;
	return `every ${seconds} s`;
}

/** A cron expression in words, for the common shapes; the expression itself otherwise. */
export function describeCron(cron: string): string {
	const f = cron.trim().split(/\s+/);
	if (f.length !== 5) return cron;
	const [min, hour, dom, mon, dow] = f;
	const rest = dom === '*' && mon === '*' && dow === '*';
	const step = (v: string) => /^\*\/(\d+)$/.exec(v)?.[1];
	if (rest && hour === '*' && step(min)) return `every ${step(min)} min`;
	if (rest && hour === '*' && min === '*') return 'every minute';
	if (rest && hour === '*' && /^\d+$/.test(min))
		return min === '0' ? 'hourly' : `hourly at :${min.padStart(2, '0')}`;
	if (rest && step(hour) && /^\d+$/.test(min)) return `every ${step(hour)} h`;
	if (rest && /^\d+$/.test(hour) && /^\d+$/.test(min))
		return `daily ${hour.padStart(2, '0')}:${min.padStart(2, '0')} UTC`;
	return cron;
}

/** A trigger in a few words, under its event on the canvas. */
export function describeTrigger(t: Trigger): string {
	switch (t.type) {
		case 'schedule':
			return t.cron
				? describeCron(t.cron)
				: t.interval_seconds
					? every(t.interval_seconds)
					: 'no schedule';
		case 'data':
			return `${t.min_new_events && t.min_new_events > 1 ? `${t.min_new_events} new events` : 'new events'} in ${t.log_name || '…'}`;
		case 'pipeline':
			return `after ${t.pipeline_id || '…'} ${(t.on ?? ['completed']).join('/')}`;
	}
}
