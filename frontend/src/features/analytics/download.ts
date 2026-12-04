'use client';

import { ApiError, API_URL, type ApiErrorBody } from '@/lib/api/client';
import { getAccessToken, getStoredOrganizationId } from '@/lib/auth/token-store';

// Fetches an authenticated API resource as a blob. The bearer token never goes into a URL, so it
// cannot leak through history, logs or referrers the way a plain link would.
export async function fetchBlob(path: string, base: 'api' | 'root' = 'api'): Promise<{ blob: Blob; filename: string | null }> {
  const headers = new Headers();
  const token = await getAccessToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const org = getStoredOrganizationId();
  if (org) headers.set('x-organization-id', org);
  const res = await fetch(`${API_URL}${base === 'api' ? '/api/v1' : ''}${path}`, { headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new ApiError(res.status, body.error?.code ?? 'ERROR', body.error?.message ?? res.statusText, body.error?.details);
  }
  const disposition = res.headers.get('content-disposition') ?? '';
  const filename = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? null;
  return { blob: await res.blob(), filename };
}

export function saveBlob(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoked on the next tick so the browser has started the download first.
  setTimeout(() => URL.revokeObjectURL(href), 0);
}

export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const { blob, filename } = await fetchBlob(path);
  saveBlob(blob, filename ?? fallbackName);
}
