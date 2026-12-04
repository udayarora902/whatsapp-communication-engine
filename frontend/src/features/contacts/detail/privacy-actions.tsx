'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { contactKeys } from '../api';
import { SectionHead } from '../shared';
import type { PrivacyRequest } from '../types';

const DONE = ['COMPLETED', 'FAILED'];
const CONFIRM_WORD = 'ERASE';

// Data subject requests: an export archive and an irreversible erasure. Both run in the worker, so
// the request is polled until it finishes.
export function PrivacyActions({ contactId, erased }: { contactId: string; erased: boolean }) {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [requestId, setRequestId] = useState<string | null>(null);
  const [eraseOpen, setEraseOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const canExport = can('contacts:export');
  const canErase = can('contacts:delete', 'org:security:manage');

  const request = useQuery({
    queryKey: ['privacy', 'request', requestId],
    queryFn: () => apiFetch<PrivacyRequest>(`/privacy/requests/${requestId}`),
    enabled: !!requestId && canExport,
    refetchInterval: (q) => (q.state.data && DONE.includes(q.state.data.status) ? false : 2000),
  });
  const start = useMutation({
    mutationFn: (kind: 'export' | 'erase') => apiFetch<PrivacyRequest>(`/privacy/contacts/${contactId}/${kind}`, { method: 'POST' }),
    onSuccess: (res, kind) => {
      setRequestId(res.id);
      if (kind === 'erase') {
        setEraseOpen(false);
        setTyped('');
        toast.success('Erasure requested. Personal data is being removed.');
        void queryClient.invalidateQueries({ queryKey: contactKeys.all });
      }
    },
    onError: (e) => toast.error(describeError(e)),
  });

  if (!canExport && !canErase) return null;
  const status = request.data?.status;

  return (
    <section aria-labelledby="privacy-head" className="grid gap-2">
      <SectionHead id="privacy-head" title="Privacy" />
      <div className="flex flex-wrap items-center gap-2">
        {canExport ? (
          <Button size="sm" loading={start.isPending && start.variables === 'export'} onClick={() => start.mutate('export')}>
            Export personal data
          </Button>
        ) : null}
        {canErase && !erased ? (
          <Button size="sm" variant="danger" onClick={() => setEraseOpen(true)}>
            Erase personal data
          </Button>
        ) : null}
      </div>
      {erased ? <p className="text-sm text-ink-soft">This contact was erased. Their personal data and messages are redacted.</p> : null}
      {requestId && canExport ? (
        <p role="status" className="text-sm text-ink-soft">
          {!status || !DONE.includes(status) ? 'Preparing the request.' : null}
          {status === 'FAILED' ? <span className="text-critical">The request failed: {request.data?.error ?? 'unknown error'}.</span> : null}
          {status === 'COMPLETED' && request.data?.downloadUrl ? (
            <a className="font-medium text-spot underline" href={request.data.downloadUrl} rel="noopener noreferrer" target="_blank">
              Download the archive (link expires soon)
            </a>
          ) : null}
          {status === 'COMPLETED' && !request.data?.downloadUrl ? 'Done.' : null}
        </p>
      ) : null}
      <Dialog
        open={eraseOpen}
        onOpenChange={(open) => {
          setEraseOpen(open);
          if (!open) setTyped('');
        }}
        title="Erase this contact's personal data?"
        description="Name, phone, email and attributes are anonymized and message text is redacted. This cannot be undone."
        footer={
          <>
            <Button onClick={() => setEraseOpen(false)}>Keep the data</Button>
            <Button
              variant="danger"
              disabled={typed !== CONFIRM_WORD}
              loading={start.isPending && start.variables === 'erase'}
              onClick={() => start.mutate('erase')}
            >
              Erase permanently
            </Button>
          </>
        }
      >
        <Field label={`Type ${CONFIRM_WORD} to confirm`}>
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
      </Dialog>
    </section>
  );
}
