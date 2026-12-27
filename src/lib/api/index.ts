export * from './client';
export * from './errors';
export * from './results';
export * from './tasks';
export * from './version';
export type { components, operations, paths } from './schema';

import type { components } from './schema';
/** A schema of the API contract by name, e.g. `Schema<'TaskRecord'>`. */
export type Schema<Name extends keyof components['schemas']> = components['schemas'][Name];
