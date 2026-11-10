import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface AppInfo {
  name: string;
  version: string;
  commitSha: string | null;
  nodeVersion: string;
  environment: string;
  uptimeSeconds: number;
  startedAt: string;
}

let cachedPackage: { name: string; version: string } | undefined;

// package.json is read at runtime from the working directory (the image keeps it at /app) so the
// compiled output does not need to embed it.
function readPackage(): { name: string; version: string } {
  if (!cachedPackage) {
    try {
      const raw = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
        name?: string;
        version?: string;
      };
      cachedPackage = { name: raw.name ?? 'whatsapp-communication-engine-backend', version: raw.version ?? '0.0.0' };
    } catch {
      cachedPackage = { name: 'whatsapp-communication-engine-backend', version: '0.0.0' };
    }
  }
  return cachedPackage;
}

export function buildAppInfo(env: NodeJS.ProcessEnv = process.env): AppInfo {
  const pkg = readPackage();
  const uptime = process.uptime();
  return {
    name: pkg.name,
    version: pkg.version,
    commitSha: env.GIT_SHA && env.GIT_SHA.length > 0 ? env.GIT_SHA : null,
    nodeVersion: process.version,
    environment: env.NODE_ENV ?? 'development',
    uptimeSeconds: Math.round(uptime),
    startedAt: new Date(Date.now() - uptime * 1000).toISOString(),
  };
}
