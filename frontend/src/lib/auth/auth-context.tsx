'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiFetch } from '@/lib/api/client';
import {
  getStoredOrganizationId,
  onAuthChange,
  refreshAccessToken,
  signOut as clearTokens,
  storeOrganizationId,
} from './token-store';

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  role: string;
  roleName: string;
}

export interface Me {
  id: string;
  email: string;
  fullName: string;
  emailVerified: boolean;
  isPlatformAdmin: boolean;
  organizations: OrganizationSummary[];
}

interface CurrentMembership {
  organizationId: string;
  role: string | null;
  permissions: string[];
}

interface AuthState {
  status: 'loading' | 'signed-in' | 'signed-out';
  me: Me | null;
  organization: OrganizationSummary | null;
  permissions: Set<string>;
  can: (...required: string[]) => boolean;
  switchOrganization: (id: string) => void;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [booted, setBooted] = useState<'pending' | 'yes' | 'no'>('pending');
  const [chosenOrgId, setChosenOrgId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    refreshAccessToken().then((token) => {
      if (alive) setBooted(token ? 'yes' : 'no');
    });
    const off = onAuthChange((signedIn) => {
      // Sign in installs a token; a failed refresh mid session means it expired or was revoked.
      if (alive) setBooted(signedIn ? 'yes' : 'no');
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => apiFetch<Me>('/auth/me'),
    enabled: booted === 'yes',
    staleTime: 60_000,
  });

  // The active organization is derived: an explicit choice, else the remembered one, else the
  // first membership. A remembered id the user no longer belongs to is ignored.
  const organizations = meQuery.data?.organizations;
  const orgId = useMemo(() => {
    if (!organizations) return null;
    const preferred = chosenOrgId ?? (typeof window === 'undefined' ? null : getStoredOrganizationId());
    return (organizations.find((o) => o.id === preferred) ?? organizations[0] ?? null)?.id ?? null;
  }, [organizations, chosenOrgId]);
  useEffect(() => {
    if (organizations) storeOrganizationId(orgId);
  }, [organizations, orgId]);

  const currentQuery = useQuery({
    queryKey: ['membership', orgId],
    queryFn: () => apiFetch<CurrentMembership>(`/organizations/${orgId}/current`),
    enabled: booted === 'yes' && !!orgId,
    staleTime: 60_000,
  });

  const switchOrganization = useCallback(
    (id: string) => {
      storeOrganizationId(id);
      setChosenOrgId(id);
      // Every cached query is tenant scoped, so nothing from the previous organization survives.
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      router.push('/');
    },
    [queryClient, router],
  );

  const signOut = useCallback(async () => {
    await clearTokens();
    storeOrganizationId(null);
    queryClient.clear();
    router.replace('/login');
  }, [queryClient, router]);

  const value = useMemo<AuthState>(() => {
    const permissions = new Set(currentQuery.data?.permissions ?? []);
    const isAdmin = meQuery.data?.isPlatformAdmin ?? false;
    const status: AuthState['status'] =
      booted === 'no' ? 'signed-out' : booted === 'pending' || meQuery.isPending ? 'loading' : 'signed-in';
    return {
      status,
      me: meQuery.data ?? null,
      organization: meQuery.data?.organizations.find((o) => o.id === orgId) ?? null,
      permissions,
      can: (...required) => isAdmin || required.every((p) => permissions.has(p)),
      switchOrganization,
      signOut,
      reload: async () => {
        await queryClient.invalidateQueries({ queryKey: ['me'] });
        await queryClient.invalidateQueries({ queryKey: ['membership'] });
      },
    };
  }, [booted, meQuery.data, meQuery.isPending, currentQuery.data, orgId, switchOrganization, signOut, queryClient]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
