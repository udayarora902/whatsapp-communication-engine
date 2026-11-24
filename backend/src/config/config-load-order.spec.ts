import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// @prisma/client loads .env into process.env when it is first required, without overriding keys
// that are already set. ConfigModule.forRoot runs while config.module is evaluated and is the
// only place that layers .env.test over .env, so it has to be evaluated before any local module
// that reaches Prisma. When the API module evaluated its guards first, the API and the worker
// disagreed on ENCRYPTION_KEY under NODE_ENV=test and the worker could not decrypt webhook secrets.
const ROOT_MODULES = ['app.module.ts', 'worker.module.ts'];

function firstLocalImport(source: string): string | undefined {
  return /^import [^;]+ from '(\.[^']+)';$/m.exec(source)?.[1];
}

describe('configuration load order', () => {
  it.each(ROOT_MODULES)('%s imports the config module before other local modules', (file) => {
    const source = readFileSync(join(__dirname, '..', file), 'utf8');
    expect(firstLocalImport(source)).toBe('./config/config.module');
  });

  it('the config module itself does not reach Prisma', () => {
    const source = readFileSync(join(__dirname, 'config.module.ts'), 'utf8');
    const local = Array.from(source.matchAll(/from '(\.[^']+)'/g), (m) => m[1]);
    expect(local.sort()).toEqual(['./configuration', './env.validation']);
  });
});
