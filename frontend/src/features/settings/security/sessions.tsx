'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { apiFetch, describeError } from '@/lib/api/client';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { Section } from '../shared/section';

interface SessionRow {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  expiresAt: string;
  current: boolean;
}

// A readable device name from the user agent; the raw string stays in the title for detail.
export function describeAgent(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? ua.slice(0, 60);
}

export function SessionsList() {
  const queryClient = useQueryClient();
  const [target, setTarget] = useState<SessionRow | null>(null);
  const sessions = useQuery({ queryKey: ['settings', 'sessions'], queryFn: () => apiFetch<SessionRow[]>('/auth/sessions') });
  const revoke = useMutation({
    mutationFn: (id: string) => apiFetch(`/auth/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setTarget(null);
      toast.success('Session signed out');
      void queryClient.invalidateQueries({ queryKey: ['settings', 'sessions'] });
    },
    onError: (e) => toast.error(describeError(e)),
  });

  let body;
  if (sessions.isPending) body = <SkeletonRows rows={3} />;
  else if (sessions.isError) body = <ErrorState error={sessions.error} onRetry={() => sessions.refetch()} />;
  else
    body = (
      <Table>
        <THead>
          <tr>
            <Th>Device</Th>
            <Th className="hidden sm:table-cell">Address</Th>
            <Th>Signed in</Th>
            <Th className="w-28"><span className="sr-only">Actions</span></Th>
          </tr>
        </THead>
        <TBody>
          {sessions.data.map((s) => (
            <Tr key={s.id}>
              <Td title={s.userAgent ?? undefined}>
                <span className="font-medium">{describeAgent(s.userAgent)}</span>{' '}
                {s.current ? <Badge tone="spot">this device</Badge> : null}
              </Td>
              <Td className="hidden tabular-nums text-ink-soft sm:table-cell">{s.ip ?? 'unknown'}</Td>
              <Td className="text-ink-soft" title={formatDateTime(s.createdAt)}>{formatRelative(s.createdAt)}</Td>
              <Td className="text-right">
                {s.current ? null : (
                  <Button size="sm" variant="danger" onClick={() => setTarget(s)}>Sign out</Button>
                )}
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    );

  return (
    <Section id="sessions" title="Where you are signed in" description="Sign out any session you do not recognise, then change your password.">
      {body}
      <ConfirmDialog
        open={!!target}
        onOpenChange={(o) => !o && setTarget(null)}
        title="Sign out this session?"
        body={`${describeAgent(target?.userAgent ?? null)} will need to sign in again.`}
        confirmLabel="Sign out session"
        pending={revoke.isPending}
        onConfirm={() => target && revoke.mutate(target.id)}
      />
    </Section>
  );
}
