'use client';

// Access tokens live only in memory. A page reload restores one through the session refresh route,
// which reads the httpOnly refresh cookie. Concurrent callers share one in flight refresh so a
// burst of 401s never rotates the refresh token twice (the backend treats reuse as theft).
let accessToken: string | null = null;
let expiresAt = 0;
let inflight: Promise<string | null> | null = null;
const listeners = new Set<(signedIn: boolean) => void>();

export function setAccessToken(token: string | null, expiresInSeconds = 900): void {
  accessToken = token;
  expiresAt = token ? Date.now() + expiresInSeconds * 1000 : 0;
  listeners.forEach((fn) => fn(token !== null));
}

export function onAuthChange(fn: (signedIn: boolean) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function getAccessToken(): Promise<string | null> {
  if (accessToken && Date.now() < expiresAt - 30_000) return accessToken;
  return refreshAccessToken();
}

export function refreshAccessToken(): Promise<string | null> {
  if (!inflight) {
    inflight = fetch('/session/refresh', { method: 'POST', credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) {
          setAccessToken(null);
          return null;
        }
        const body = (await res.json()) as { accessToken: string; accessExpiresIn: number };
        setAccessToken(body.accessToken, body.accessExpiresIn);
        return body.accessToken;
      })
      .catch(() => null)
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export async function signOut(): Promise<void> {
  await fetch('/session/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => undefined);
  setAccessToken(null);
}

const ORG_KEY = 'wce.organizationId';

export function getStoredOrganizationId(): string | null {
  try {
    return window.localStorage.getItem(ORG_KEY);
  } catch {
    return null;
  }
}

export function storeOrganizationId(id: string | null): void {
  try {
    if (id) window.localStorage.setItem(ORG_KEY, id);
    else window.localStorage.removeItem(ORG_KEY);
  } catch {
    // Storage can be unavailable in private modes; the org then resets on reload.
  }
}
