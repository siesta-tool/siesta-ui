import { describe, expect, it } from 'vitest';
import { csvHeader, formatOf, jsonKeys, mappingToRequest, suggestMapping, xesKeys } from './sniff';

describe('sniffing', () => {
	it('reads formats from extensions', () => {
		expect(formatOf('orders.CSV')).toBe('csv');
		expect(formatOf('log.jsonl')).toBeNull();
	});
	it('reads a CSV header', () => {
		expect(csvHeader('\uFEFForder_id,"event, name",time\r\no1,a,b')).toEqual([
			'order_id',
			'event, name',
			'time'
		]);
	});
	it('reads JSON keys from arrays and JSON Lines, even cut off', () => {
		expect(jsonKeys('[{"a": 1, "b": {"x": "}"}}, {"c": 2}, {"d": ')).toEqual(['a', 'b', 'c']);
		expect(jsonKeys('{"a":1}\n{"b":2}\n{"c"')).toEqual(['a', 'b']);
	});
	it('reads XES event keys', () => {
		const xes =
			'<trace><string key="concept:name" value="t1"/><event><string key="concept:name" value="a"/><date key="time:timestamp" value="x"/></event>';
		expect(xesKeys(xes)).toEqual(['concept:name', 'time:timestamp']);
	});
});

describe('suggestMapping', () => {
	it('guesses the README example', () => {
		const m = suggestMapping('csv', ['order_id', 'event', 'time', 'channel']);
		expect(mappingToRequest(m)).toEqual({
			trace_id: 'order_id',
			activity: 'event',
			start_timestamp: 'time',
			attributes: ['channel']
		});
	});
	it('uses the XES names for XES', () => {
		expect(mappingToRequest(suggestMapping('xes', []))).toEqual({
			trace_id: 'concept:name',
			activity: 'concept:name',
			start_timestamp: 'time:timestamp',
			attributes: ['*']
		});
	});
	it('sends composite columns as a list', () => {
		const m = suggestMapping('csv', ['a', 'b']);
		m.trace_id = ['a', 'b'];
		expect(mappingToRequest(m).trace_id).toEqual(['a', 'b']);
	});
});
