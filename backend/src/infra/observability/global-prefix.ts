// Infrastructure routes served without the api prefix so probes and scrapers use stable paths.
export const API_PREFIX_EXCLUDES = ['health/live', 'health/ready', 'health/info', 'metrics'];
