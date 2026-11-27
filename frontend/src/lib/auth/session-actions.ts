'use client';

import { ApiError, API_URL } from '@/lib/api/client';
import { setAccessToken } from './token-store';

interface SessionTokens {
  accessToken: string;
  accessExpiresIn: number;
}

export interface MfaChallenge {
  mfaRequired: true;
  mfaToken: string;
}

type SessionResult = { tokens?: SessionTokens; mfaRequired?: boolean; mfaToken?: string } & Record<string, unknown>;

// Calls a session route handler; on success the access token is installed in memory.
export async function sessionAction(action: string, body: unknown): Promise<SessionResult> {
  const res = await fetch(`/session/${action}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as SessionResult & { error?: { code?: string; message?: string } };
  if (!res.ok) {
    throw new ApiError(res.status, json.error?.code ?? 'ERROR', json.error?.message ?? 'Request failed');
  }
  if (json.tokens?.accessToken) setAccessToken(json.tokens.accessToken, json.tokens.accessExpiresIn);
  return json;
}

// Public auth endpoints that do not create a session go straight to the API.
export async function publicApi<T>(path: string, init: { method?: string; json?: unknown } = {}): Promise<T> {
  const res = await fetch(`${API_URL}/api/v1${path}`, {
    method: init.method ?? (init.json === undefined ? 'GET' : 'POST'),
    headers: init.json === undefined ? undefined : { 'content-type': 'application/json' },
    body: init.json === undefined ? undefined : JSON.stringify(init.json),
  });
  if (res.status === 204) return undefined as T;
  const json = (await res.json().catch(() => ({}))) as T & { error?: { code?: string; message?: string } };
  if (!res.ok) throw new ApiError(res.status, json.error?.code ?? 'ERROR', json.error?.message ?? 'Request failed');
  return json;
}

export function safeNext(next: string | null): string {
  // Only same site relative paths are honoured, so a crafted link cannot bounce users elsewhere.
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}
