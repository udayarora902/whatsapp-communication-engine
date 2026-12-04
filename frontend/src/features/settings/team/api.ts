'use client';

import { useQuery } from '@tanstack/react-query';
import { ApiError, apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';

export interface RoleView {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: string[];
}

export interface MemberView {
  id: string;
  userId: string;
  status: 'ACTIVE' | 'SUSPENDED' | string;
  availability: 'ONLINE' | 'AWAY' | 'OFFLINE' | string;
  joinedAt: string;
  user: { id: string; email: string; fullName: string; lastLoginAt: string | null } | null;
  role: { id: string; key: string; name: string } | null;
}

export interface InvitationView {
  id: string;
  email: string;
  expiresAt: string;
  createdAt: string;
  role: { key: string; name: string } | null;
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export const TEAM_KEYS = {
  roles: ['settings', 'roles'] as const,
  members: (page: number) => ['settings', 'members', page] as const,
  invitations: ['settings', 'invitations'] as const,
};

export function useRoles() {
  const { can } = useAuth();
  return useQuery({
    queryKey: TEAM_KEYS.roles,
    queryFn: () => apiFetch<RoleView[]>('/roles'),
    enabled: can('members:read'),
    staleTime: 60_000,
  });
}

// Team errors the API raises with a code; each gets a sentence that says what to do instead.
export function describeTeamError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'LAST_OWNER') return 'This is the last owner of the workspace. Make someone else an owner first, then change or remove this person.';
    if (error.code === 'ALREADY_MEMBER') return 'That person is already a member of this workspace.';
    if (error.code === 'SYSTEM_ROLE') return 'Built in roles cannot be changed or deleted. Create a custom role instead.';
  }
  return describeError(error);
}
