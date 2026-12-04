'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';

export interface OrganizationDetail {
  id: string;
  name: string;
  kind?: 'STANDARD' | 'AGENCY' | string;
  parentOrganizationId?: string | null;
  settings?: Record<string, unknown> | null;
}

export function readRequireMfa(settings: OrganizationDetail['settings']): boolean {
  const security = settings && typeof settings === 'object' ? (settings as Record<string, unknown>).security : null;
  return !!security && typeof security === 'object' && (security as Record<string, unknown>).requireMfa === true;
}

// The active organization's record, used for kind (agency) and security settings.
export function useOrganization() {
  const { organization } = useAuth();
  const id = organization?.id;
  return useQuery({
    queryKey: ['settings', 'organization', id],
    queryFn: () => apiFetch<OrganizationDetail>(`/organizations/${id}`),
    enabled: !!id,
    staleTime: 60_000,
  });
}
