import 'server-only';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

// The refresh token is the long lived credential, so it only ever lives in an httpOnly,
// SameSite=Strict cookie scoped to the session routes. The browser keeps the short lived access
// token in memory and asks these handlers for a new one.
export const REFRESH_COOKIE = 'wce_rt';
export const SESSION_HINT_COOKIE = 'wce_session';
const API = process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

interface TokenPair {
  accessToken: string;
  refreshToken: string;
  accessExpiresIn: number;
  refreshExpiresIn: number;
}

type Json = Record<string, unknown>;

export async function callApi(
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: Json }> {
  const res = await fetch(`${API}/api/v1${path}`, {
    method: init.method ?? 'POST',
    headers: { 'content-type': 'application/json', ...init.headers },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: 'no-store',
  });
  const text = await res.text();
  let body: Json = {};
  try {
    body = text ? (JSON.parse(text) as Json) : {};
  } catch {
    body = { error: { code: 'UPSTREAM_INVALID', message: 'The API returned an unreadable response' } };
  }
  return { status: res.status, body };
}

function isTokenPair(value: unknown): value is TokenPair {
  const v = value as Partial<TokenPair> | null;
  return !!v && typeof v.accessToken === 'string' && typeof v.refreshToken === 'string';
}

// Moves the refresh token from an API response into the cookie and strips it from the body.
export async function respondWithSession(status: number, body: Json): Promise<NextResponse> {
  const store = await cookies();
  const pair = isTokenPair(body.tokens) ? body.tokens : isTokenPair(body) ? body : null;
  if (pair) {
    const secure = process.env.NODE_ENV === 'production';
    store.set(REFRESH_COOKIE, pair.refreshToken, {
      httpOnly: true,
      secure,
      sameSite: 'strict',
      path: '/session',
      maxAge: pair.refreshExpiresIn,
    });
    // A non secret marker lets the proxy route signed out visitors without reading the token.
    store.set(SESSION_HINT_COOKIE, '1', { httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: pair.refreshExpiresIn });
    const tokens = { accessToken: pair.accessToken, accessExpiresIn: pair.accessExpiresIn };
    const next = body.tokens ? { ...body, tokens } : tokens;
    return NextResponse.json(next, { status });
  }
  return NextResponse.json(body, { status });
}

export async function readRefreshToken(): Promise<string | undefined> {
  return (await cookies()).get(REFRESH_COOKIE)?.value;
}

export async function clearSession(): Promise<void> {
  const store = await cookies();
  store.delete({ name: REFRESH_COOKIE, path: '/session' });
  store.delete(SESSION_HINT_COOKIE);
}

// Same origin check: session routes only accept requests issued by this app's own pages.
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  return origin === new URL(request.url).origin;
}
