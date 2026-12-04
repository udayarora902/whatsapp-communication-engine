'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Textarea } from '@/components/ui/input';
import { apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { campaignKeys } from '../api';
import { CANCELLABLE, EDITABLE, type Campaign } from '../types';

type Action = 'pause' | 'resume' | 'cancel' | 'approve' | 'reject' | 'delete';

export function LifecycleActions({ campaign }: { campaign: Campaign }) {
  const { can, me } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState<'cancel' | 'delete' | 'reject' | null>(null);
  const [reason, setReason] = useState('');
  const s = campaign.status;

  const act = useMutation({
    mutationFn: (action: Action) =>
      action === 'delete'
        ? apiFetch(`/campaigns/${campaign.id}`, { method: 'DELETE' })
        : apiFetch(`/campaigns/${campaign.id}/${action}`, { method: 'POST', json: action === 'reject' ? { reason: reason.trim() || undefined } : {} }),
    onSuccess: (_, action) => {
      setConfirm(null);
      setReason('');
      const done: Record<Action, string> = {
        pause: 'Paused',
        resume: 'Resumed',
        cancel: 'Campaign cancelled',
        approve: 'Approved',
        reject: 'Sent back to draft',
        delete: 'Draft deleted',
      };
      toast.success(done[action]);
      void queryClient.invalidateQueries({ queryKey: campaignKeys.all });
      if (action === 'delete') router.push('/campaigns');
    },
    onError: (e) => toast.error(describeError(e)),
  });
  const pending = (a: Action) => act.isPending && act.variables === a;
  const busy = act.isPending;
  const execute = can('campaigns:execute');
  const ownCampaign = !!me && campaign.createdById === me.id;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {EDITABLE.includes(s) && can('campaigns:write') ? (
        <Link href={`/campaigns/${campaign.id}/edit`} className={buttonVariants({ variant: s === 'DRAFT' ? 'primary' : 'secondary' })}>
          {s === 'DRAFT' ? 'Continue editing' : 'Edit'}
        </Link>
      ) : null}
      {s === 'PENDING_APPROVAL' && can('campaigns:approve') ? (
        <>
          <Button variant="primary" loading={pending('approve')} disabled={busy} onClick={() => act.mutate('approve')} title={ownCampaign ? 'You created this campaign; the workspace may require someone else to approve it.' : undefined}>
            Approve
          </Button>
          <Button disabled={busy} onClick={() => setConfirm('reject')}>
            Reject
          </Button>
        </>
      ) : null}
      {(s === 'RUNNING' || s === 'QUEUING') && execute ? (
        <Button loading={pending('pause')} disabled={busy} onClick={() => act.mutate('pause')}>
          Pause
        </Button>
      ) : null}
      {s === 'PAUSED' && execute ? (
        <Button variant="primary" loading={pending('resume')} disabled={busy} onClick={() => act.mutate('resume')}>
          Resume
        </Button>
      ) : null}
      {CANCELLABLE.includes(s) && execute ? (
        <Button variant="danger" disabled={busy} onClick={() => setConfirm('cancel')}>
          Cancel campaign
        </Button>
      ) : null}
      {s === 'DRAFT' && can('campaigns:write') ? (
        <Button variant="danger" disabled={busy} onClick={() => setConfirm('delete')}>
          Delete draft
        </Button>
      ) : null}
      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={(o) => setConfirm(o ? 'cancel' : null)}
        title={`Cancel ${campaign.name}?`}
        body="Nobody else in the audience will get it. Messages already sent stay sent. A cancelled campaign cannot be restarted."
        confirmLabel="Cancel campaign"
        onConfirm={() => act.mutate('cancel')}
        pending={pending('cancel')}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => setConfirm(o ? 'delete' : null)}
        title={`Delete ${campaign.name}?`}
        body="The draft and its settings are removed."
        confirmLabel="Delete draft"
        onConfirm={() => act.mutate('delete')}
        pending={pending('delete')}
      />
      <Dialog
        open={confirm === 'reject'}
        onOpenChange={(o) => setConfirm(o ? 'reject' : null)}
        title="Send this campaign back?"
        description="It returns to draft so the author can change it."
        footer={
          <>
            <Button onClick={() => setConfirm(null)}>Keep it waiting</Button>
            <Button variant="danger" loading={pending('reject')} onClick={() => act.mutate('reject')}>
              Reject
            </Button>
          </>
        }
      >
        <Field label="What should change (optional)">
          <Textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </Dialog>
    </div>
  );
}
