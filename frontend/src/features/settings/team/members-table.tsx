'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/input';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useUrlState } from '@/hooks/use-url-state';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatRelative } from '@/lib/utils';
import { FormError } from '../shared/section';
import { describeTeamError, TEAM_KEYS, useRoles, type MemberView, type Paginated } from './api';

const PAGE_SIZE = 25;
const AVAILABILITY_TONE = { ONLINE: 'success', AWAY: 'warning', OFFLINE: 'neutral' } as const;

type Action = { kind: 'role' | 'suspend' | 'reactivate' | 'remove'; member: MemberView };

function RoleDialog({ member, onClose }: { member: MemberView; onClose: () => void }) {
  const queryClient = useQueryClient();
  const roles = useRoles();
  const [role, setRole] = useState(member.role?.key ?? '');
  const change = useMutation({
    mutationFn: () => apiFetch(`/members/${member.id}`, { method: 'PATCH', json: { role } }),
    onSuccess: () => {
      toast.success('Role changed');
      void queryClient.invalidateQueries({ queryKey: ['settings', 'members'] });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Change role of ${member.user?.fullName ?? 'member'}`}
      description="The new permissions apply on their next request."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={change.isPending} disabled={role === member.role?.key} onClick={() => change.mutate()}>
            Change role
          </Button>
        </>
      }
    >
      <Field label="Role">
        <Select value={role} onChange={(e) => setRole(e.target.value)}>
          {(roles.data ?? []).map((r) => (
            <option key={r.id} value={r.key}>{r.name}</option>
          ))}
        </Select>
      </Field>
      <FormError message={change.error ? describeTeamError(change.error) : null} />
    </Dialog>
  );
}

export function MembersTable() {
  const { can, me } = useAuth();
  const url = useUrlState();
  const page = Math.max(1, Number(url.get('page', '1')) || 1);
  const queryClient = useQueryClient();
  const [action, setAction] = useState<Action | null>(null);
  const members = useQuery({
    queryKey: TEAM_KEYS.members(page),
    queryFn: () => apiFetch<Paginated<MemberView>>(`/members?page=${page}&pageSize=${PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });
  const mutate = useMutation({
    mutationFn: (a: Action) =>
      a.kind === 'remove'
        ? apiFetch(`/members/${a.member.id}`, { method: 'DELETE' })
        : apiFetch(`/members/${a.member.id}`, { method: 'PATCH', json: { status: a.kind === 'suspend' ? 'SUSPENDED' : 'ACTIVE' } }),
    onSuccess: (_d, a) => {
      toast.success(a.kind === 'remove' ? 'Member removed' : a.kind === 'suspend' ? 'Member suspended' : 'Member reactivated');
      setAction(null);
      void queryClient.invalidateQueries({ queryKey: ['settings', 'members'] });
    },
  });
  const manage = can('members:manage');

  if (members.isPending) return <SkeletonRows rows={4} />;
  if (members.isError) return <ErrorState error={members.error} onRetry={() => members.refetch()} />;
  if (members.data.items.length === 0) return <EmptyState title="No members on this page" body="Go back to the first page." />;

  const name = action?.member.user?.fullName ?? 'this member';
  return (
    <div>
      <Table aria-label="Members">
        <THead>
          <tr>
            <Th>Member</Th>
            <Th>Role</Th>
            <Th>Status</Th>
            <Th className="hidden md:table-cell">Availability</Th>
            <Th className="hidden lg:table-cell">Last sign in</Th>
            {manage ? <Th className="w-12"><span className="sr-only">Actions</span></Th> : null}
          </tr>
        </THead>
        <TBody>
          {members.data.items.map((m) => {
            const self = m.userId === me?.id;
            return (
              <Tr key={m.id}>
                <Td>
                  <div className="grid">
                    <span className="run-in">{m.user?.fullName ?? 'Unknown'}{self ? <span className="ml-1.5 font-normal text-ink-muted">(you)</span> : null}</span>
                    <span className="break-all text-2xs text-ink-muted">{m.user?.email}</span>
                  </div>
                </Td>
                <Td className="text-ink-soft">{m.role?.name ?? 'No role'}</Td>
                <Td><StatusBadge status={m.status} /></Td>
                <Td className="hidden md:table-cell">
                  <Badge tone={AVAILABILITY_TONE[m.availability as keyof typeof AVAILABILITY_TONE] ?? 'neutral'}>{String(m.availability ?? 'offline').toLowerCase()}</Badge>
                </Td>
                <Td className="hidden text-ink-soft lg:table-cell">{m.user?.lastLoginAt ? formatRelative(m.user.lastLoginAt) : 'never'}</Td>
                {manage ? (
                  <Td className="text-right">
                    <Menu>
                      <MenuTrigger asChild>
                        <Button size="icon" variant="ghost" aria-label={`Actions for ${m.user?.fullName ?? m.user?.email}`}><MoreHorizontal /></Button>
                      </MenuTrigger>
                      <MenuContent align="end">
                        <MenuItem onSelect={() => setAction({ kind: 'role', member: m })}>Change role</MenuItem>
                        {self ? null : m.status === 'SUSPENDED' ? (
                          <MenuItem onSelect={() => setAction({ kind: 'reactivate', member: m })}>Reactivate</MenuItem>
                        ) : (
                          <MenuItem onSelect={() => setAction({ kind: 'suspend', member: m })}>Suspend</MenuItem>
                        )}
                        {self ? null : (
                          <>
                            <MenuSeparator />
                            <MenuItem className="text-critical" onSelect={() => setAction({ kind: 'remove', member: m })}>Remove from workspace</MenuItem>
                          </>
                        )}
                      </MenuContent>
                    </Menu>
                  </Td>
                ) : null}
              </Tr>
            );
          })}
        </TBody>
      </Table>
      {members.data.total > PAGE_SIZE ? (
        <Pagination page={page} pageSize={PAGE_SIZE} total={members.data.total} onPage={(p) => url.set({ page: p }, { resetPage: false })} />
      ) : null}
      {action?.kind === 'role' ? <RoleDialog member={action.member} onClose={() => setAction(null)} /> : null}
      <ConfirmDialog
        open={!!action && action.kind !== 'role'}
        onOpenChange={(o) => {
          if (!o) {
            setAction(null);
            mutate.reset();
          }
        }}
        title={action?.kind === 'remove' ? `Remove ${name}?` : action?.kind === 'suspend' ? `Suspend ${name}?` : `Reactivate ${name}?`}
        body={
          <>
            {action?.kind === 'remove'
              ? 'They lose access to this workspace immediately. Their conversations and notes stay. To return they need a new invitation.'
              : action?.kind === 'suspend'
                ? 'They cannot open this workspace until reactivated. Nothing they made is deleted.'
                : 'They can open this workspace again with their current role.'}
            {mutate.error ? <span role="alert" className="mt-2 block font-medium text-critical">{describeTeamError(mutate.error)}</span> : null}
          </>
        }
        confirmLabel={action?.kind === 'remove' ? 'Remove member' : action?.kind === 'suspend' ? 'Suspend member' : 'Reactivate'}
        pending={mutate.isPending}
        onConfirm={() => action && mutate.mutate(action)}
      />
    </div>
  );
}
