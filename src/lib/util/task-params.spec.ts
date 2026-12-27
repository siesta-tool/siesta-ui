import { describe, expect, it } from 'vitest';
import { flatParams, taskLog, taskNamespace } from './task-params';

describe('task params', () => {
	it('reads flat form and query parameters', () => {
		const p = { log_file: 'orders.csv', log_name: 'orders', storage_namespace: 'siesta' };
		expect(taskLog(p)).toBe('orders');
		expect(taskNamespace(p)).toBe('siesta');
	});

	it('opens a JSON body up one level, keeping deeper objects', () => {
		const p = {
			index_config: { log_name: 'orders', field_mappings: { csv: { trace_id: 'order_id' } } }
		};
		expect(taskLog(p)).toBe('orders');
		expect(flatParams(p)).toEqual({
			log_name: 'orders',
			field_mappings: { csv: { trace_id: 'order_id' } }
		});
	});

	it('returns null without a log', () => {
		expect(taskLog({})).toBeNull();
		expect(taskLog(null)).toBeNull();
	});
});
