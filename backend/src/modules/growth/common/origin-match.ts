// Allowed origins are https only, optionally with a single leading wildcard label and a port.
export const ALLOWED_ORIGIN_PATTERN =
  /^https:\/\/(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(:\d{1,5})?$/;

export function normalizeAllowedOrigin(value: string): string {
  return value.trim().toLowerCase().replace(/\/+$/, '');
}

export function isValidAllowedOrigin(value: string): boolean {
  return ALLOWED_ORIGIN_PATTERN.test(normalizeAllowedOrigin(value));
}

interface ParsedOrigin {
  host: string;
  port: string;
}

function parseOrigin(value: string): ParsedOrigin | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) {
      return null;
    }
    if (url.pathname !== '/' || url.search || url.hash) {
      return null;
    }
    return { host: url.hostname.toLowerCase(), port: url.port };
  } catch {
    return null;
  }
}

function matchesOne(origin: ParsedOrigin, allowed: string): boolean {
  const normalized = normalizeAllowedOrigin(allowed);
  const wildcard = normalized.startsWith('https://*.');
  const parsed = parseOrigin(wildcard ? normalized.replace('*.', 'wildcard.') : normalized);
  if (!parsed || parsed.port !== origin.port) {
    return false;
  }
  if (!wildcard) {
    return parsed.host === origin.host;
  }
  // A wildcard covers any depth of subdomain but not the apex domain itself.
  const suffix = `.${parsed.host.slice('wildcard.'.length)}`;
  return origin.host.endsWith(suffix) && origin.host.length > suffix.length;
}

export function originMatches(
  origin: string | undefined | null,
  allowed: readonly string[],
): boolean {
  if (!origin || origin === 'null') {
    return false;
  }
  const parsed = parseOrigin(origin);
  if (!parsed) {
    return false;
  }
  return allowed.some((entry) => matchesOne(parsed, entry));
}
