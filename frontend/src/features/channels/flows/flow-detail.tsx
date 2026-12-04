'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { FormError, NoAccess, Section, toastError } from '../shared';
import { checkFlowJson } from './flow-json';
import type { FlowRow } from './flow-list';
import { FlowResponses } from './flow-responses';

interface SyncResult {
  flow: FlowRow;
  metaStatus: string;
  validationErrors: Array<{ error: string; message: string; lineStart?: number }>;
}

function useFlowAction(id: string, path: 'sync' | 'publish', onDone: (r: SyncResult) => void) {
  return useMutation({
    mutationFn: () => apiFetch<SyncResult>(`/whatsapp-flows/${id}/${path}`, { method: 'POST' }),
    onSuccess: (r) => {
      onDone(r);
      toast.success(r.validationErrors?.length ? 'Meta found problems in this flow' : path === 'sync' ? 'Synced to Meta' : 'Flow published');
    },
    onError: toastError,
  });
}

export function FlowDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const flow = useQuery({ queryKey: ['flows', id], queryFn: () => apiFetch<FlowRow>(`/whatsapp-flows/${id}`), enabled: can('templates:read') });
  const [metaErrors, setMetaErrors] = useState<SyncResult['validationErrors']>([]);
  if (!can('templates:read')) return <NoAccess what="WhatsApp flows" />;
  if (flow.isPending) return <div className="p-6"><Skeleton className="h-80 w-full" /></div>;
  if (flow.isError) return <ErrorState error={flow.error} onRetry={() => flow.refetch()} />;
  // Keyed by updatedAt so the editor restarts from the saved definition after every server change.
  return <FlowView key={flow.data.updatedAt} flow={flow.data} metaErrors={metaErrors} onMetaErrors={setMetaErrors} />;
}

function FlowView({ flow: f, metaErrors, onMetaErrors }: { flow: FlowRow; metaErrors: SyncResult['validationErrors']; onMetaErrors: (e: SyncResult['validationErrors']) => void }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const id = f.id;
  const serverJson = JSON.stringify(f.definition, null, 2);
  const [text, setText] = useState(serverJson);
  const [confirmDeprecate, setConfirmDeprecate] = useState(false);
  const local = checkFlowJson(text);
  const dirty = text !== serverJson;
  const manage = can('templates:manage');
  const editable = f.status === 'DRAFT' && manage;
  const onFlow = (next: FlowRow) => {
    qc.setQueryData(['flows', id], next);
    void qc.invalidateQueries({ queryKey: ['flows'], refetchType: 'none' });
  };
  const save = useMutation({
    mutationFn: () => apiFetch<FlowRow>(`/whatsapp-flows/${id}`, { method: 'PATCH', json: { definition: local.value } }),
    onSuccess: (next) => { onFlow(next); toast.success('Flow saved'); },
  });
  const onSynced = (r: SyncResult) => { onMetaErrors(r.validationErrors ?? []); onFlow(r.flow); };
  const sync = useFlowAction(id, 'sync', onSynced);
  const publish = useFlowAction(id, 'publish', onSynced);
  const deprecate = useMutation({
    mutationFn: () => apiFetch<FlowRow>(`/whatsapp-flows/${id}/deprecate`, { method: 'POST' }),
    onSuccess: (next) => { setConfirmDeprecate(false); onFlow(next); toast.success('Flow deprecated'); },
    onError: toastError,
  });
  const preview = useMutation({
    mutationFn: () => apiFetch<{ previewUrl: string | null }>(`/whatsapp-flows/${id}/preview`),
    onSuccess: (p) => (p.previewUrl ? window.open(p.previewUrl, '_blank', 'noopener,noreferrer') : toast.error('Meta returned no preview link')),
    onError: toastError,
  });

  return (
    <div className="grid gap-6 pb-10">
      <PageHeader
        title={f.name}
        description={<span className="flex items-center gap-2"><StatusBadge status={f.status} />{f.metaFlowId ? <span className="tabular-nums">Meta id {f.metaFlowId}</span> : 'Not synced to Meta yet'}</span>}
        actions={
          <>
            <Link href="/settings/flows" className="text-sm text-spot underline">All flows</Link>
            {f.metaFlowId ? <Button size="sm" onClick={() => preview.mutate()} loading={preview.isPending}>Open preview</Button> : null}
            {manage && f.status === 'DRAFT' ? <Button size="sm" onClick={() => sync.mutate()} loading={sync.isPending} disabled={dirty}>Sync to Meta</Button> : null}
            {manage && f.status === 'DRAFT' ? <Button size="sm" variant="primary" onClick={() => publish.mutate()} loading={publish.isPending} disabled={dirty || !f.metaFlowId}>Publish</Button> : null}
            {manage && f.status === 'PUBLISHED' ? <Button size="sm" variant="danger" onClick={() => setConfirmDeprecate(true)}>Deprecate</Button> : null}
          </>
        }
      />
      <div className="grid max-w-5xl gap-8 px-6">
        <Section title="Flow JSON" actions={editable ? <Button size="sm" onClick={() => save.mutate()} disabled={!dirty || local.errors.length > 0} loading={save.isPending}>Save draft</Button> : null}>
          {!editable && f.status !== 'DRAFT' ? <p className="text-sm text-ink-soft">Published flows are read only. Create a new flow to change it.</p> : null}
          {dirty && f.status === 'DRAFT' ? <p className="text-sm text-ink-soft">Save the draft before syncing or publishing.</p> : null}
          <Textarea
            aria-label="Flow JSON definition"
            aria-invalid={local.errors.length > 0 || undefined}
            spellCheck={false}
            readOnly={!editable}
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-h-96 font-mono text-2xs leading-5"
          />
          {local.errors.length > 0 ? (
            <ul role="alert" className="grid gap-0.5 border-l-2 border-critical pl-3 text-2xs text-critical">
              {local.errors.map((e) => <li key={e}>{e}</li>)}
            </ul>
          ) : null}
          {metaErrors.length > 0 ? (
            <div role="alert" className="grid gap-1 border-l-2 border-warning pl-3 text-sm">
              <p className="font-medium">Meta validation</p>
              <ul className="text-2xs">{metaErrors.map((e, i) => <li key={i}>{e.lineStart ? `Line ${e.lineStart}: ` : ''}{e.message || e.error}</li>)}</ul>
            </div>
          ) : null}
          <FormError error={save.error} />
        </Section>
        <FlowResponses flowId={f.id} flowName={f.name} />
      </div>
      <ConfirmDialog
        open={confirmDeprecate}
        onOpenChange={setConfirmDeprecate}
        title="Deprecate this flow?"
        body="Customers can no longer open it from new messages. Templates that use it keep working until Meta removes the flow."
        confirmLabel="Deprecate flow"
        pending={deprecate.isPending}
        onConfirm={() => deprecate.mutate()}
      />
    </div>
  );
}
