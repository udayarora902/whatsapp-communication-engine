'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { apiFetch, describeError } from '@/lib/api/client';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/utils';
import { SecretOnce } from '../shared/secret';
import { Section } from '../shared/section';
import { ApiKeySheet, type ApiKeyView } from './api-key-sheet';

const KEY = ['settings', 'api-keys'];

function keyState(k: ApiKeyView): { label: string; tone: 'success' | 'neutral' | 'critical' } {
  if (k.revokedAt) return { label: 'revoked', tone: 'neutral' };
  if (k.expiresAt && new Date(k.expiresAt).getTime() < Date.now()) return { label: 'expired', tone: 'critical' };
  return { label: 'active', tone: 'success' };
}

export function ApiKeys() {
  const queryClient = useQueryClient();
  const [secret, setSecret] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ open: boolean; key: ApiKeyView | null }>({ open: false, key: null });
  const [confirm, setConfirm] = useState<{ kind: 'rotate' | 'revoke'; key: ApiKeyView } | null>(null);
  const keys = useQuery({ queryKey: KEY, queryFn: () => apiFetch<ApiKeyView[]>('/api-keys') });
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const act = useMutation({
    mutationFn: (c: { kind: 'rotate' | 'revoke'; key: ApiKeyView }) =>
      c.kind === 'rotate'
        ? apiFetch<{ secret: string }>(`/api-keys/${c.key.id}/rotate`, { method: 'POST' })
        : apiFetch<undefined>(`/api-keys/${c.key.id}`, { method: 'DELETE' }),
    onSuccess: (res, c) => {
      setConfirm(null);
      if (c.kind === 'rotate' && res) setSecret(res.secret);
      else toast.success('Key revoked');
      void refresh();
    },
    onError: (e) => toast.error(describeError(e)),
  });

  let body;
  if (keys.isPending) body = <SkeletonRows rows={3} />;
  else if (keys.isError) body = <ErrorState error={keys.error} onRetry={() => keys.refetch()} />;
  else if (keys.data.length === 0)
    body = (
      <EmptyState
        title="No API keys yet"
        body="Create a key for each system that calls the WhatsApp Communication Engine API, so you can revoke one without breaking the others."
        action={<Button variant="primary" onClick={() => setSheet({ open: true, key: null })}><Plus /> New API key</Button>}
      />
    );
  else
    body = (
      <Table aria-label="API keys">
        <THead>
          <tr>
            <Th>Name</Th>
            <Th>Key</Th>
            <Th className="hidden md:table-cell">Scopes</Th>
            <Th className="hidden lg:table-cell">Limits</Th>
            <Th className="hidden sm:table-cell">Last used</Th>
            <Th className="w-12"><span className="sr-only">Actions</span></Th>
          </tr>
        </THead>
        <TBody>
          {keys.data.map((k) => {
            const state = keyState(k);
            const active = state.label === 'active';
            return (
              <Tr key={k.id} className={active ? undefined : 'text-ink-muted'}>
                <Td>
                  <span className="run-in">{k.name}</span> {active ? null : <Badge tone={state.tone}>{state.label}</Badge>}
                </Td>
                <Td><code data-testid="key-prefix" className="font-mono text-sm">{k.prefix}...</code></Td>
                <Td className="hidden max-w-64 md:table-cell"><span className="line-clamp-2 font-mono text-2xs">{k.scopes.join(', ')}</span></Td>
                <Td className="hidden text-ink-soft lg:table-cell">
                  {formatNumber(k.rateLimitPerMinute)}/min, {k.allowedIps.length ? `${k.allowedIps.length} IP rule${k.allowedIps.length > 1 ? 's' : ''}` : 'any IP'}
                  {k.expiresAt ? `, expires ${formatDateTime(k.expiresAt)}` : ''}
                </Td>
                <Td className="hidden text-ink-soft sm:table-cell">{k.lastUsedAt ? formatRelative(k.lastUsedAt) : 'never'}</Td>
                <Td className="text-right">
                  {active ? (
                    <Menu>
                      <MenuTrigger asChild>
                        <Button size="icon" variant="ghost" aria-label={`Actions for ${k.name}`}><MoreHorizontal /></Button>
                      </MenuTrigger>
                      <MenuContent align="end">
                        <MenuItem onSelect={() => setSheet({ open: true, key: k })}>Edit</MenuItem>
                        <MenuItem onSelect={() => setConfirm({ kind: 'rotate', key: k })}>Rotate secret</MenuItem>
                        <MenuSeparator />
                        <MenuItem className="text-critical" onSelect={() => setConfirm({ kind: 'revoke', key: k })}>Revoke</MenuItem>
                      </MenuContent>
                    </Menu>
                  ) : null}
                </Td>
              </Tr>
            );
          })}
        </TBody>
      </Table>
    );

  return (
    <Section
      id="api-keys"
      title="API keys"
      description="Keys authenticate server to server calls. Each key carries only the scopes you give it."
      actions={keys.data?.length ? <Button variant="primary" onClick={() => setSheet({ open: true, key: null })}><Plus /> New API key</Button> : null}
    >
      {secret ? <SecretOnce label="This is the full API key." value={secret} onDone={() => setSecret(null)} /> : null}
      {body}
      <ApiKeySheet
        apiKey={sheet.key}
        open={sheet.open}
        onOpenChange={(o) => setSheet((s) => ({ ...s, open: o }))}
        onSaved={(r) => {
          if (r.secret) setSecret(r.secret);
          else toast.success('Key saved');
          void refresh();
        }}
      />
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.kind === 'rotate' ? `Rotate ${confirm.key.name}?` : `Revoke ${confirm?.key.name ?? 'key'}?`}
        body={
          confirm?.kind === 'rotate'
            ? 'A new secret is issued with the same settings and the current secret stops working immediately. Update the system that uses it right away.'
            : 'Requests made with this key fail from now on. This cannot be undone.'
        }
        confirmLabel={confirm?.kind === 'rotate' ? 'Rotate secret' : 'Revoke key'}
        pending={act.isPending}
        onConfirm={() => confirm && act.mutate(confirm)}
      />
    </Section>
  );
}
