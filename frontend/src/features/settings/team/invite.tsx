'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { FormError, Section } from '../shared/section';
import { describeTeamError, TEAM_KEYS, useRoles, type InvitationView } from './api';

const schema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(254),
  role: z.string().min(1, 'Choose a role'),
});

export function InviteSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const roles = useRoles();
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { email: '', role: 'support_agent' } });
  const invite = useMutation({
    mutationFn: (v: z.infer<typeof schema>) => apiFetch('/members/invitations', { method: 'POST', json: v }),
    onSuccess: (_d, v) => {
      toast.success(`Invitation sent to ${v.email}`);
      form.reset({ email: '', role: v.role });
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: TEAM_KEYS.invitations });
    },
  });
  // Owners are made by promoting an existing member, never by invitation to a stranger.
  const options = (roles.data ?? []).filter((r) => r.key !== 'owner');
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Invite a teammate"
      description="They get an email with a link that works for 7 days. Inviting the same address again replaces the earlier link."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="invite-form" variant="primary" loading={invite.isPending}>
            Send invitation
          </Button>
        </>
      }
    >
      <form id="invite-form" onSubmit={form.handleSubmit((v) => invite.mutate(v))} className="grid gap-4" noValidate>
        <Field label="Email" error={form.formState.errors.email?.message}>
          <Input type="email" autoComplete="off" placeholder="name@brand.com" {...form.register('email')} />
        </Field>
        <Field label="Role" hint="What they can see and do. You can change it later." error={form.formState.errors.role?.message}>
          <Select {...form.register('role')} disabled={roles.isPending}>
            {options.map((r) => (
              <option key={r.id} value={r.key}>
                {r.name}
              </option>
            ))}
          </Select>
        </Field>
        <FormError message={invite.error ? describeTeamError(invite.error) : roles.error ? describeTeamError(roles.error) : null} />
      </form>
    </Sheet>
  );
}

export function PendingInvitations() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<InvitationView | null>(null);
  const list = useQuery({ queryKey: TEAM_KEYS.invitations, queryFn: () => apiFetch<InvitationView[]>('/members/invitations') });
  const revoke = useMutation({
    mutationFn: (id: string) => apiFetch(`/members/invitations/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setTarget(null);
      toast.success('Invitation revoked');
      void queryClient.invalidateQueries({ queryKey: TEAM_KEYS.invitations });
    },
    onError: (e) => toast.error(describeTeamError(e)),
  });
  if (list.isSuccess && list.data.length === 0) return null;
  return (
    <Section id="invitations" title="Pending invitations" description="Links that have not been accepted yet.">
      {list.isPending ? (
        <SkeletonRows rows={2} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (
        <Table>
          <THead>
            <tr>
              <Th>Email</Th>
              <Th>Role</Th>
              <Th className="hidden sm:table-cell">Expires</Th>
              <Th className="w-24"><span className="sr-only">Actions</span></Th>
            </tr>
          </THead>
          <TBody>
            {list.data.map((inv) => (
              <Tr key={inv.id}>
                <Td className="break-all font-medium">{inv.email}</Td>
                <Td className="text-ink-soft">{inv.role?.name ?? 'Unknown role'}</Td>
                <Td className="hidden text-ink-soft sm:table-cell" title={formatDateTime(inv.expiresAt)}>{formatRelative(inv.expiresAt)}</Td>
                <Td className="text-right">
                  {can('members:manage') ? (
                    <Button size="sm" variant="danger" onClick={() => setTarget(inv)}>Revoke</Button>
                  ) : null}
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      <ConfirmDialog
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title="Revoke this invitation?"
        body={`The link sent to ${target?.email ?? ''} stops working. You can invite them again later.`}
        confirmLabel="Revoke invitation"
        pending={revoke.isPending}
        onConfirm={() => target && revoke.mutate(target.id)}
      />
    </Section>
  );
}
