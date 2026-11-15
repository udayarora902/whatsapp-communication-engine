// Infrastructure and public growth routes served without the api prefix so probes, scrapers,
// short links and embeddable widgets keep stable, short paths.
export const API_PREFIX_EXCLUDES = [
  'health/live',
  'health/ready',
  'health/info',
  'metrics',
  'l/:code',
  'w/:slug',
  'widget/v1.js',
];
