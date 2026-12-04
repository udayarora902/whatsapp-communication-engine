'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Select, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/states';
import { apiFetch, describeError } from '@/lib/api/client';
import { formatDateTime } from '@/lib/utils';
import { contactKeys } from '../api';
import { OptInBadge, SectionHead } from '../shared';
import type { ConsentRecord, OptInStatus } from '../types';

const SOURCES = [
  ['agent', 'Told an agent'],
  ['phone_call', 'On a phone call'],
  ['web_form', 'Web or checkout form'],
  ['in_store', 'In store'],
  ['customer_request', 'Customer asked by message'],
] as const;

export function ConsentPanel({ contactId, status, canWrite }: { contactId: string; status: OptInStatus; canWrite: boolean }) {
  const queryClient = useQueryClient();
  const [action, setAction] = useState<'opt-in' | 'opt-out' | null>(null);
  const [reason, setReason] = useState('');
  const [source, setSource] = useState<string>('agent');
  const [reasonError, setReasonError] = useState<string | undefined>();
  const history = useQuery({
    queryKey: contactKeys.consents(contactId),
    queryFn: () => apiFetch<ConsentRecord[]>(`/contacts/${contactId}/consents`),
  });

  const change = useMutation({
    mutationFn: (kind: 'opt-in' | 'opt-out') =>
      apiFetch(`/contacts/${contactId}/${kind}`, { method: 'POST', json: { source, evidence: { reason: reason.trim() } } }),
    onSuccess: (_, kind) => {
      toast.success(kind === 'opt-in' ? 'Contact opted in' : 'Contact opted out');
      setAction(null);
      setReason('');
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
    },
    onError: (e) => setReasonError(describeError(e)),
  });

  const submit = () => {
    if (!action) return;
    if (reason.trim().length < 3) {
      setReasonError('Say how or why consent changed, so it can be shown later');
      return;
    }
    setReasonError(undefined);
    change.mutate(action);
  };

  return (
    <section aria-labelledby="consent-head" className="grid gap-2">
      <SectionHead
        id="consent-head"
        title="Consent"
        action={
          canWrite ? (
            <div className="flex gap-1">
              {status !== 'OPTED_IN' ? (
                <Button size="sm" onClick={() => setAction('opt-in')}>
                  Record opt-in
                </Button>
              ) : null}
              {status !== 'OPTED_OUT' ? (
                <Button size="sm" variant="danger" onClick={() => setAction('opt-out')}>
                  Opt out
                </Button>
              ) : null}
            </div>
          ) : undefined
        }
      />
      <div className="flex items-center gap-2 text-sm">
        Current: <OptInBadge status={status} />
      </div>
      {history.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : history.isError ? (
        <p className="text-sm text-critical">
          Consent history did not load. <button className="underline" onClick={() => history.refetch()}>Try again</button>
        </p>
      ) : history.data.length === 0 ? (
        <p className="text-sm text-ink-muted">No consent recorded yet.</p>
      ) : (
        <ol className="divide-y divide-rule text-sm">
          {history.data.map((r) => (
            <li key={r.id} className="grid grid-cols-[auto_1fr_auto] items-baseline gap-2 py-1.5">
              <OptInBadge status={r.status} />
              <span className="min-w-0 truncate text-ink-soft" title={typeof r.evidence?.reason === 'string' ? r.evidence.reason : undefined}>
                {r.source.replace(/_/g, ' ')}
                {typeof r.evidence?.reason === 'string' ? `: ${r.evidence.reason}` : ''}
              </span>
              <time className="text-2xs tabular-nums text-ink-muted" dateTime={r.recordedAt}>
                {formatDateTime(r.recordedAt)}
              </time>
            </li>
          ))}
        </ol>
      )}
      <Dialog
        open={action !== null}
        onOpenChange={(open) => {
          if (!open) {
            setAction(null);
            setReasonError(undefined);
          }
        }}
        title={action === 'opt-out' ? 'Opt this contact out' : 'Record an opt-in'}
        description={
          action === 'opt-out'
            ? 'They stop receiving campaigns and marketing messages straight away.'
            : 'Only record consent the customer actually gave. This entry is kept as evidence.'
        }
        footer={
          <>
            <Button onClick={() => setAction(null)}>Cancel</Button>
            <Button variant={action === 'opt-out' ? 'danger' : 'primary'} loading={change.isPending} onClick={submit}>
              {action === 'opt-out' ? 'Opt out' : 'Record opt-in'}
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          <Field label="How it happened">
            <Select value={source} onChange={(e) => setSource(e.target.value)}>
              {SOURCES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Reason" error={reasonError}>
            <Textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="For example: asked to stop offers on a call on 3 Dec" />
          </Field>
        </div>
      </Dialog>
    </section>
  );
}
