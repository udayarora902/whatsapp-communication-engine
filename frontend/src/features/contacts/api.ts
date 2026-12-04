'use client';

import { useQuery } from '@tanstack/react-query';
import { API_URL, ApiError, apiFetch, type ApiErrorBody } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { getAccessToken, getStoredOrganizationId } from '@/lib/auth/token-store';
import type { AttributeDefinition, Contact, Paginated, Tag } from './types';

// Query keys are scoped by area first so a mutation can invalidate a whole area at once.
export const contactKeys = {
  all: ['contacts'] as const,
  list: (params: string) => ['contacts', 'list', params] as const,
  detail: (id: string) => ['contacts', 'detail', id] as const,
  timeline: (id: string) => ['contacts', 'timeline', id] as const,
  consents: (id: string) => ['contacts', 'consents', id] as const,
  notes: (id: string) => ['contacts', 'notes', id] as const,
  tags: ['tags'] as const,
  attributes: ['contact-attributes'] as const,
  imports: ['contacts', 'imports'] as const,
  segments: ['segments'] as const,
};

export interface ContactListParams {
  search?: string;
  tagIds?: string;
  optInStatus?: string;
  createdFrom?: string;
  createdTo?: string;
  updatedFrom?: string;
  updatedTo?: string;
  sortBy?: string;
  sortOrder?: string;
  page?: number;
  pageSize?: number;
}

export function toQuery(params: object): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') q.set(key, String(value));
  }
  return q.toString();
}

export function useContacts(params: ContactListParams, enabled = true) {
  const query = toQuery(params);
  return useQuery({
    queryKey: contactKeys.list(query),
    queryFn: ({ signal }) => apiFetch<Paginated<Contact>>(`/contacts?${query}`, { signal }),
    enabled,
    placeholderData: (previous) => previous,
  });
}

export function useTags() {
  const { can } = useAuth();
  return useQuery({
    queryKey: contactKeys.tags,
    queryFn: () => apiFetch<Tag[]>('/tags'),
    enabled: can('contacts:read'),
    staleTime: 60_000,
  });
}

export function useAttributeDefinitions() {
  const { can } = useAuth();
  return useQuery({
    queryKey: contactKeys.attributes,
    queryFn: () => apiFetch<AttributeDefinition[]>('/contact-attributes'),
    enabled: can('contacts:read'),
    staleTime: 60_000,
  });
}

// The export endpoint streams CSV, so it is fetched with the bearer token and saved as a blob;
// a plain link could not carry the Authorization header.
export async function downloadContactsCsv(query: string): Promise<void> {
  const headers = new Headers();
  const token = await getAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const orgId = getStoredOrganizationId();
  if (orgId) headers.set('x-organization-id', orgId);
  const res = await fetch(`${API_URL}/api/v1/contacts/export${query ? `?${query}` : ''}`, { headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new ApiError(res.status, body.error?.code ?? 'ERROR', body.error?.message ?? 'Export failed');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `contacts-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoked on the next tick so the browser has started the download before the url dies.
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

// Field level messages from a 409 or 422 response, keyed by the form field they belong to.
export function fieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof ApiError)) return {};
  const details = (error.details ?? {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  if (typeof details.field === 'string') out[details.field] = error.message;
  if (details.attributes && typeof details.attributes === 'object') {
    for (const [key, message] of Object.entries(details.attributes as Record<string, string>)) {
      out[`attributes.${key}`] = message;
    }
  }
  return out;
}
