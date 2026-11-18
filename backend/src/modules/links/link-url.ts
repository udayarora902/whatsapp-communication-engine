import { randomInt } from 'node:crypto';
import { isIP } from 'node:net';
import { isPrivateIp } from '../../infra/http/ssrf-guard';

const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const CODE_LENGTH = 8;
export const CODE_PATTERN = /^[A-Za-z0-9]{4,32}$/;
export const MAX_TARGET_LENGTH = 2048;

const BLOCKED_HOSTS = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata',
  '169.254.169.254',
  '0.0.0.0',
]);
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa'];

// randomInt is unbiased, so every code is uniformly drawn from 62^8 values.
export function generateCode(length = CODE_LENGTH): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }
  return out;
}

export class UnsafeTargetError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'UnsafeTargetError';
  }
}

// The server never fetches the target, the visitor's browser does, so the risk is an open redirect
// into private infrastructure rather than SSRF. Syntactic checks are enough and keep link creation
// free of DNS lookups during campaign sends.
export function parseSafeTarget(raw: string): URL {
  if (raw.length > MAX_TARGET_LENGTH) {
    throw new UnsafeTargetError(`Target URL exceeds ${MAX_TARGET_LENGTH} characters`);
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UnsafeTargetError('Target URL is not a valid absolute URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UnsafeTargetError('Only http and https targets are allowed');
  }
  if (url.username || url.password) {
    throw new UnsafeTargetError('Target URL must not contain credentials');
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || BLOCKED_HOSTS.has(host) || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new UnsafeTargetError('Target host is not public');
  }
  if (isIP(host)) {
    if (isPrivateIp(host) || host.startsWith('::ffff:172.') || host.startsWith('::ffff:169.254')) {
      throw new UnsafeTargetError('Target host is not public');
    }
    return url;
  }
  // Single label names only resolve on internal networks.
  if (!host.includes('.')) {
    throw new UnsafeTargetError('Target host is not public');
  }
  return url;
}

export const DEFAULT_UTM = { utm_source: 'whatsapp-communication-engine', utm_medium: 'whatsapp' } as const;

// Caller keys may be given with or without the utm_ prefix; empty values are dropped.
export function normalizeUtm(input: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input ?? {})) {
    if (typeof value !== 'string' || value.trim() === '') {
      continue;
    }
    const clean = key.trim().toLowerCase();
    if (!/^[a-z0-9_]{1,40}$/.test(clean)) {
      continue;
    }
    out[clean.startsWith('utm_') ? clean : `utm_${clean}`] = value.trim().slice(0, 200);
  }
  return out;
}

// Precedence from lowest to highest: platform defaults, parameters already present in the target
// (a marketer who hand wrote them meant it), then explicit caller overrides.
export function mergeUtm(
  target: URL,
  defaults: Record<string, string>,
  overrides: Record<string, string>,
): { url: URL; utm: Record<string, string> } {
  const url = new URL(target.toString());
  const applied: Record<string, string> = {};
  for (const [key, value] of Object.entries(defaults)) {
    if (!url.searchParams.has(key)) {
      url.searchParams.set(key, value);
    }
  }
  for (const [key, value] of Object.entries(overrides)) {
    url.searchParams.set(key, value);
  }
  for (const [key, value] of url.searchParams.entries()) {
    if (key.startsWith('utm_')) {
      applied[key] = value;
    }
  }
  return { url, utm: applied };
}

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/gi;
const TRAILING_PUNCTUATION = /[.,;:!?'"*~_]$/;
const PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}

// Strips punctuation that belongs to the sentence, and closing brackets only when unbalanced, so
// "(see https://x.com/a_(b))" keeps the inner parentheses but drops the outer one.
export function trimUrlCandidate(candidate: string): string {
  let url = candidate;
  for (;;) {
    const last = url.slice(-1);
    if (TRAILING_PUNCTUATION.test(last)) {
      url = url.slice(0, -1);
      continue;
    }
    const open = PAIRS[last];
    if (open && count(url, last) > count(url, open)) {
      url = url.slice(0, -1);
      continue;
    }
    return url;
  }
}

export interface UrlMatch {
  url: string;
  start: number;
  end: number;
}

export function findUrls(text: string): UrlMatch[] {
  const out: UrlMatch[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = trimUrlCandidate(match[0]);
    const start = match.index ?? 0;
    if (/^https?:\/\/[^/?#]+/i.test(url)) {
      out.push({ url, start, end: start + url.length });
    }
  }
  return out;
}

export function isShortLink(url: string, shortLinkBaseUrl: string): boolean {
  const base = shortLinkBaseUrl.replace(/\/+$/, '').toLowerCase();
  return url.toLowerCase().startsWith(`${base}/`);
}

// Template placeholders such as {{1}} are filled per recipient later, so the URL is not final yet.
export function isDynamicUrl(url: string): boolean {
  return url.includes('{{') || url.includes('}}');
}

export function replaceUrls(text: string, matches: UrlMatch[], map: Map<string, string>): string {
  let out = '';
  let cursor = 0;
  for (const m of matches) {
    out += text.slice(cursor, m.start) + (map.get(m.url) ?? m.url);
    cursor = m.end;
  }
  return out + text.slice(cursor);
}
