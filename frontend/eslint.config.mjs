import next from 'eslint-config-next';

const config = [
  { ignores: ['.next/**', '.next-e2e-*/**', 'node_modules/**', 'src/lib/api/schema.d.ts', 'playwright-report/**', 'test-results/**'] },
  ...next,
];

export default config;
