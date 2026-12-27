/** Display names of the API's operations, by request path. */
const LABELS: Record<string, string> = {
	'/indexing/upload': 'Upload log file',
	'/indexing/run': 'Indexing run',
	'/indexing/delete_batch': 'Delete batch',
	'/querying/detection': 'Pattern detection',
	'/querying/statistics': 'Pattern statistics',
	'/querying/exploration': 'Pattern exploration',
	'/mining/run': 'Constraint mining',
	'/analyser/directly_follows': 'Directly-follows',
	'/analyser/loop_detection': 'Loop detection',
	'/analyser/durations': 'Durations',
	'/analyser/bottlenecks': 'Bottlenecks',
	'/analyser/attribute_deviations': 'Attribute deviations',
	'/analyser/temporal_deviations': 'Temporal deviations',
	'/analyser/ngrams': 'N-grams',
	'/analyser/rare_rules': 'Rare rules',
	'/analyser/targeted_rules': 'Targeted rules',
	'/analyser/dfg_model': 'DFG model',
	'/analyser/bpmn': 'BPMN model',
	'/analyser/petri_net': 'Petri net',
	'/manager/log_metadata': 'Log metadata',
	'/manager/query': 'SQL query',
	'/manager/delete_log': 'Delete log',
	'/manager/delete_namespace': 'Delete namespace'
};

/** Split a task's endpoint ("POST /mining/run", "CLI miner") into its parts. */
export function parseEndpoint(endpoint: string): { method: string; path: string; cli: boolean } {
	const [method, ...rest] = endpoint.trim().split(/\s+/);
	return { method, path: rest.join(' '), cli: method === 'CLI' };
}

/** "Constraint mining", or "miner (CLI)", or the path for an unknown endpoint. */
export function endpointLabel(endpoint: string): string {
	const { path, cli } = parseEndpoint(endpoint);
	if (cli) return `${path} (CLI)`;
	return LABELS[path] ?? path;
}

/** The API group of an endpoint: "mining", "analyser", ... */
export function endpointGroup(endpoint: string): string {
	const { path, cli } = parseEndpoint(endpoint);
	return cli ? 'cli' : (path.split('/')[1] ?? '');
}
