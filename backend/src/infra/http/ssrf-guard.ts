import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

const BLOCKED_HOSTNAMES = new Set(['localhost', 'metadata.google.internal', '169.254.169.254']);

export function isPrivateIp(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  const lower = ip.toLowerCase();
  return (
    lower === '::1' ||
    lower === '::' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80') ||
    lower.startsWith('::ffff:127.') ||
    lower.startsWith('::ffff:10.') ||
    lower.startsWith('::ffff:192.168.')
  );
}

export class SsrfBlockedError extends Error {
  constructor(target: string) {
    super(`Outbound request blocked by SSRF policy: ${target}`);
    this.name = 'SsrfBlockedError';
  }
}

export async function assertPublicUrl(rawUrl: string, allowHttp = false): Promise<URL> {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) {
    throw new SsrfBlockedError(`${url.protocol} scheme not allowed`);
  }
  const host = url.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.internal') || host.endsWith('.local')) {
    throw new SsrfBlockedError(host);
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) {
      throw new SsrfBlockedError(host);
    }
    return url;
  }
  const records = await lookup(host, { all: true });
  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new SsrfBlockedError(`${host} resolves to private address`);
    }
  }
  return url;
}
