'use client';

import createClient, { type Middleware } from 'openapi-fetch';
import type { paths } from './schema';
import { getAccessToken, getStoredOrganizationId, refreshAccessToken } from '@/lib/auth/token-store';

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

export interface ApiErrorBody {
  error?: { code?: string; message?: string; details?: unknown; requestId?: string };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const auth: Middleware = {
  async onRequest({ request }) {
    const token = await getAccessToken();
    if (token) request.headers.set('Authorization', `Bearer ${token}`);
    const orgId = getStoredOrganizationId();
    if (orgId && !request.headers.has('x-organization-id')) request.headers.set('x-organization-id', orgId);
    return request;
  },
  async onResponse({ request, response }) {
    // One transparent retry after a refresh covers access tokens that expired mid flight.
    if (response.status !== 401 || request.headers.get('x-retried') === '1') return response;
    const token = await refreshAccessToken();
    if (!token) return response;
    const retry = new Request(request, { headers: new Headers(request.headers) });
    retry.headers.set('Authorization', `Bearer ${token}`);
    retry.headers.set('x-retried', '1');
    return fetch(retry);
  },
};

export const api = createClient<paths>({ baseUrl: API_URL });
api.use(auth);

// Unwraps an openapi-fetch result into data or a typed ApiError so React Query sees failures.
export async function unwrap<T>(promise: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  const { data, error, response } = await promise;
  if (error !== undefined || !response.ok) {
    const body = (error ?? {}) as ApiErrorBody;
    throw new ApiError(
      response.status,
      body.error?.code ?? (response.status === 0 ? 'NETWORK' : 'ERROR'),
      body.error?.message ?? response.statusText ?? 'Request failed',
      body.error?.details,
      body.error?.requestId,
    );
  }
  return data as T;
}

// Untyped escape hatch for endpoints whose OpenAPI response is not described.
export async function apiFetch<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = await getAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const orgId = getStoredOrganizationId();
  if (orgId && !headers.has('x-organization-id')) headers.set('x-organization-id', orgId);
  if (init.json !== undefined) headers.set('content-type', 'application/json');
  const res = await fetch(`${API_URL}/api/v1${path}`, {
    ...init,
    headers,
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
  });
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => ({}))) as unknown;
  if (!res.ok) {
    const err = (body as ApiErrorBody).error ?? {};
    throw new ApiError(res.status, err.code ?? 'ERROR', err.message ?? res.statusText, err.details, err.requestId);
  }
  return body as T;
}

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'NETWORK' || error.status === 0) return 'Cannot reach WhatsApp Communication Engine. Check your connection and try again.';
    return error.message;
  }
  if (error instanceof TypeError) return 'Cannot reach WhatsApp Communication Engine. Check your connection and try again.';
  return 'Something went wrong. Try again.';
}
