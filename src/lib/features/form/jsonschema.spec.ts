import { describe, expect, it } from 'vitest';
import { formatLoose, kindOf, parseLoose, properties, prune, type JsonSchema } from './jsonschema';

const root: JsonSchema = {
	$defs: {
		RowFilter: {
			type: 'object',
			properties: {
				column: { type: 'string' },
				op: { enum: ['eq', 'ne'], default: 'eq' },
				value: {}
			},
			required: ['column']
		},
		Metric: {
			type: 'object',
			properties: { where: { type: 'array', items: { $ref: '#/$defs/RowFilter' } } }
		}
	},
	type: 'object',
	properties: {
		metric: { $ref: '#/$defs/Metric', description: 'What is measured' },
		message: { anyOf: [{ type: 'string' }, { type: 'null' }], default: null, title: 'Message' },
		categories: { type: 'array', items: { enum: ['a', 'b', '*'], type: 'string' }, default: ['*'] },
		groups: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
		pairs: {
			anyOf: [
				{ type: 'array', items: { type: 'array', items: { type: 'string' } } },
				{ type: 'null' }
			]
		},
		headers: { type: 'object', additionalProperties: { type: 'string' } },
		top_k: { anyOf: [{ type: 'integer', minimum: 1 }, { type: 'null' }] },
		limit: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
		mixed: { anyOf: [{ type: 'integer' }, { type: 'string' }] }
	},
	required: ['metric']
};

describe('kinds', () => {
	const by = Object.fromEntries(properties(root, root).map((p) => [p.name, p]));

	it('resolves refs to nested objects and keeps the outer description', () => {
		expect(by.metric.kind).toBe('object');
		expect(by.metric.description).toBe('What is measured');
		expect(by.metric.required).toBe(true);
	});

	it('reads nullable values', () => {
		expect(by.message.kind).toBe('string');
		expect(by.message.nullable).toBe(true);
		expect(by.message.label).toBe('Message');
		expect(by.top_k).toMatchObject({ kind: 'integer', nullable: true, min: 1 });
	});

	it('reads lists', () => {
		expect(by.categories).toMatchObject({ kind: 'enum-list', options: ['a', 'b', '*'] });
		expect(by.groups.kind).toBe('list-of-lists');
		expect(by.pairs).toMatchObject({ kind: 'list-of-lists', nullable: true });
		expect(kindOf(root.$defs!.Metric.properties!.where, root).kind).toBe('object-list');
	});

	it('reads maps, bounds and mixed types', () => {
		expect(by.headers.kind).toBe('string-map');
		expect(by.limit).toMatchObject({ kind: 'number', min: 0, max: 1 });
		expect(by.mixed.kind).toBe('any');
	});
});

describe('loose values', () => {
	it('parses JSON where it can, text otherwise', () => {
		expect(parseLoose('true')).toBe(true);
		expect(parseLoose('5')).toBe(5);
		expect(parseLoose('["a"]')).toEqual(['a']);
		expect(parseLoose('web')).toBe('web');
		expect(parseLoose('  ')).toBeUndefined();
	});

	it('quotes strings that would read back as something else', () => {
		expect(formatLoose('web')).toBe('web');
		expect(formatLoose('5')).toBe('"5"');
		expect(formatLoose(5)).toBe('5');
		expect(parseLoose(formatLoose('true'))).toBe('true');
	});
});

describe('prune', () => {
	it('drops undefined values and empty objects, keeps empty lists', () => {
		expect(prune({ a: undefined, b: {}, c: { d: undefined }, e: [], f: 0 })).toEqual({
			e: [],
			f: 0
		});
	});
});
