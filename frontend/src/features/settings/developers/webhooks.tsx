'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { apiFetch, describeError } from '@/lib/api/client';
import { formatRelative } from '@/lib/utils';
import { SecretOnce } from '../shared/secret';
import { Section } from '../shared/section';
import { DeliveriesSheet } from './deliveries';
import { WebhookSheet, type WebhookView } from './webhook-sheet';

const KEY = ['settings', 'webhooks'];
type Confirm = { kind: 'rotate' | 'delete'; hook: WebhookView };

export function Webhooks() {
  const queryClient = useQueryClient();
  const [secret, setSecret] = useState<string | null>(null);
  const [sheet, setSheet] = useState<{ open: boolean; hook: WebhookView | null }>({ open: false, hook: null });
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [deliveriesFor, setDeliveriesFor] = useState<WebhookView | null>(null);
  const hooks = useQuery({ queryKey: KEY, queryFn: () => apiFetch<WebhookView[]>('/webhooks/subscriptions') });
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const act = useMutation({
    mutationFn: (c: Confirm) =>
      c.kind === 'rotate'
        ? apiFetch<{ secret: string }>(`/webhooks/subscriptions/${c.hook.id}/rotate-secret`, { method: 'POST' })
        : apiFetch<undefined>(`/webhooks/subscriptions/${c.hook.id}`, { method: 'DELETE' }),
    onSuccess: (res, c) => {
      setConfirm(null);
      if (c.kind === 'rotate' && res) setSecret(res.secret);
      else toast.success('Webhook deleted');
      void refresh();
    },
    onError: (e) => toast.error(describeError(e)),
  });
  const ping = useMutation({
    mutationFn: (hook: WebhookView) => apiFetch(`/webhooks/subscriptions/${hook.id}/test`, { method: 'POST' }),
    onSuccess: (_d, hook) => {
      toast.success('Test ping queued');
      void queryClient.invalidateQueries({ queryKey: ['settings', 'webhook-deliveries', hook.id] });
      setDeliveriesFor(hook);
    },
    onError: (e) => toast.error(describeError(e)),
  });
  const openNew = () => setSheet({ open: true, hook: null });
  const disabled = (hooks.data ?? []).filter((h) => h.disabledAt);

  let body;
  if (hooks.isPending) body = <SkeletonRows rows={3} />;
  else if (hooks.isError) body = <ErrorState error={hooks.error} onRetry={() => hooks.refetch()} />;
  else if (hooks.data.length === 0)
    body = (
      <EmptyState
        title="No webhooks yet"
        body="Add an endpoint to receive contacts, messages and orders as they happen, instead of polling the API."
        action={<Button variant="primary" onClick={openNew}><Plus /> New webhook</Button>}
      />
    );
  else
    body = (
      <Table aria-label="Webhooks">
        <THead>
          <tr>
            <Th>Endpoint</Th>
            <Th className="hidden md:table-cell">Events</Th>
            <Th className="hidden sm:table-cell">Last delivered</Th>
            <Th className="w-56"><span className="sr-only">Actions</span></Th>
          </tr>
        </THead>
        <TBody>
          {hooks.data.map((h) => (
            <Tr key={h.id}>
              <Td>
                <div className="grid">
                  <span className="break-all font-mono text-sm">{h.url}</span>
                  <span className="flex flex-wrap gap-1 text-2xs text-ink-muted">
                    {h.description}
                    {!h.isActive ? <Badge>paused</Badge> : null}
                    {h.disabledAt ? <Badge tone="critical">disabled after failures</Badge> : null}
                    {h.failureCount > 0 && !h.disabledAt ? <Badge tone="warning">{h.failureCount} failures in a row</Badge> : null}
                  </span>
                </div>
              </Td>
              <Td className="hidden max-w-72 md:table-cell"><span className="line-clamp-2 font-mono text-2xs">{h.events.join(', ')}</span></Td>
              <Td className="hidden text-ink-soft sm:table-cell">{h.lastDeliveredAt ? formatRelative(h.lastDeliveredAt) : 'never'}</Td>
              <Td>
                <div className="flex justify-end gap-1">
                  <Button size="sm" onClick={() => ping.mutate(h)} loading={ping.isPending && ping.variables?.id === h.id}>Send test</Button>
                  <Button size="sm" onClick={() => setDeliveriesFor(h)}>Deliveries</Button>
                  <Menu>
                    <MenuTrigger asChild>
                      <Button size="icon" variant="ghost" aria-label={`Actions for ${h.url}`}><MoreHorizontal /></Button>
                    </MenuTrigger>
                    <MenuContent align="end">
                      <MenuItem onSelect={() => setSheet({ open: true, hook: h })}>Edit</MenuItem>
                      <MenuItem onSelect={() => setConfirm({ kind: 'rotate', hook: h })}>Rotate signing secret</MenuItem>
                      <MenuSeparator />
                      <MenuItem className="text-critical" onSelect={() => setConfirm({ kind: 'delete', hook: h })}>Delete</MenuItem>
                    </MenuContent>
                  </Menu>
                </div>
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    );

  return (
    <Section
      id="webhooks"
      title="Webhooks"
      description="Each delivery is signed with the endpoint's secret (HMAC SHA-256) and retried with backoff when it fails."
      actions={hooks.data?.length ? <Button variant="primary" onClick={openNew}><Plus /> New webhook</Button> : null}
    >
      {secret ? <SecretOnce label="This is the signing secret for the endpoint." value={secret} onDone={() => setSecret(null)} /> : null}
      {disabled.map((h) => (
        <BoxedListing key={h.id} heading="Webhook disabled" action={<Button size="sm" onClick={() => setSheet({ open: true, hook: h })}>Review</Button>}>
          <span className="break-all">{h.url}</span> stopped receiving events after repeated failures. Fix the endpoint, then turn it back on.
        </BoxedListing>
      ))}
      {body}
      <WebhookSheet
        webhook={sheet.hook}
        open={sheet.open}
        onOpenChange={(o) => setSheet((s) => ({ ...s, open: o }))}
        onSaved={(s) => {
          if (s) setSecret(s);
          else toast.success('Webhook saved');
          void refresh();
        }}
      />
      <DeliveriesSheet webhook={deliveriesFor} onOpenChange={(o) => !o && setDeliveriesFor(null)} />
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.kind === 'rotate' ? 'Rotate the signing secret?' : 'Delete this webhook?'}
        body={
          confirm?.kind === 'rotate'
            ? 'Deliveries are signed with the new secret from now on. Update your receiver right away or it will reject them.'
            : 'No more events are sent to this endpoint and its delivery history is deleted.'
        }
        confirmLabel={confirm?.kind === 'rotate' ? 'Rotate secret' : 'Delete webhook'}
        pending={act.isPending}
        onConfirm={() => confirm && act.mutate(confirm)}
      />
    </Section>
  );
}
