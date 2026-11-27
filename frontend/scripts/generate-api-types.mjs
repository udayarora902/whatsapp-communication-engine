// Generates src/lib/api/schema.d.ts from the backend OpenAPI document.
// Usage: API_DOCS_URL=http://localhost:3000/docs-json pnpm api:types
// The backend serves /docs-json outside production. The JSON snapshot is committed so builds do
// not need a running backend.
import { writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const url = process.env.API_DOCS_URL ?? 'http://localhost:3000/docs-json';
const snapshot = new URL('../src/lib/api/openapi.json', import.meta.url);
const res = await fetch(url);
if (!res.ok) {
  throw new Error(`Could not fetch ${url}: ${res.status}`);
}
await writeFile(snapshot, JSON.stringify(await res.json(), null, 2));
execFileSync('node_modules/.bin/openapi-typescript', ['src/lib/api/openapi.json', '-o', 'src/lib/api/schema.d.ts'], {
  stdio: 'inherit',
});
