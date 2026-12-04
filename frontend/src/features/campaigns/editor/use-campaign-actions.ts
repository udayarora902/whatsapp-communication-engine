'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { toast } from 'sonner';
import { apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { campaignKeys } from '../api';
import type { Campaign, ChannelSummary } from '../types';
import { isPast, toPayload, zonedToUtc, type Values } from './form-model';

export type ActionKind = 'draft' | 'submit' | 'schedule' | 'start';

// Every action saves the form first, so what is approved, scheduled or started is exactly what
// is on screen. One busy flag covers all of them, which also stops double submits.
export function useCampaignActions(form: UseFormReturn<Values>, initial: Campaign | undefined) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState<Campaign | undefined>(initial);
  const [busy, setBusy] = useState<ActionKind | 'test' | null>(null);
  const [version, setVersion] = useState(initial?.createdAt ?? '');
  const inflight = useRef<Promise<Campaign | null> | null>(null);

  const save = async (): Promise<Campaign | null> => {
    if (inflight.current) return inflight.current;
    const run = (async () => {
      const valid = await form.trigger();
      if (!valid) {
        form.setFocus(Object.keys(form.formState.errors)[0] as keyof Values);
        return null;
      }
      const values = form.getValues();
      if (saved && !form.formState.isDirty) return saved;
      const result = await apiFetch<Campaign>(saved ? `/campaigns/${saved.id}` : '/campaigns', {
        method: saved ? 'PATCH' : 'POST',
        json: toPayload(values),
      });
      form.reset(values);
      setSaved(result);
      setVersion(String(Date.now()));
      queryClient.setQueryData(campaignKeys.detail(result.id), result);
      void queryClient.invalidateQueries({ queryKey: campaignKeys.all });
      return result;
    })();
    inflight.current = run;
    try {
      return await run;
    } finally {
      inflight.current = null;
    }
  };

  const run = async (kind: ActionKind) => {
    if (busy) return;
    setBusy(kind);
    form.clearErrors('root');
    try {
      const campaign = await save();
      if (!campaign) return;
      if (kind === 'draft') {
        toast.success('Draft saved');
        if (!initial) router.replace(`/campaigns/${campaign.id}/edit`);
        return;
      }
      if (kind === 'submit') await apiFetch(`/campaigns/${campaign.id}/submit`, { method: 'POST' });
      if (kind === 'schedule') await apiFetch(`/campaigns/${campaign.id}/schedule`, { method: 'POST', json: {} });
      if (kind === 'start') await apiFetch(`/campaigns/${campaign.id}/start`, { method: 'POST' });
      toast.success(kind === 'submit' ? 'Sent for approval' : kind === 'schedule' ? 'Campaign scheduled' : 'Campaign started');
      void queryClient.invalidateQueries({ queryKey: campaignKeys.all });
      router.push(`/campaigns/${campaign.id}`);
    } catch (error) {
      form.setError('root', { message: describeError(error) });
    } finally {
      setBusy(null);
    }
  };

  const ensureSaved = async () => {
    try {
      return (await save())?.id ?? null;
    } catch (error) {
      form.setError('root', { message: describeError(error) });
      return null;
    }
  };

  return { saved, busy, version, run, ensureSaved };
}

// Why each action is unavailable right now, in words; null means it can run.
export function disabledReasons(
  v: Values,
  ctx: { can: ReturnType<typeof useAuth>['can']; saved?: Campaign; channel?: ChannelSummary },
): Record<ActionKind, string | null> {
  const approvalPending = v.requiresApproval && !ctx.saved?.approvedAt;
  const runBlock = !ctx.can('campaigns:execute')
    ? 'You need permission to send campaigns'
    : approvalPending
      ? 'It needs approval before it can send'
      : ctx.channel && ctx.channel.status !== 'CONNECTED'
        ? 'The sending number is not connected'
        : !v.templateId && !v.abEnabled
          ? 'Choose a template in step 3'
          : null;
  const instant = v.scheduledAt ? zonedToUtc(v.scheduledAt, v.timezone) : null;
  return {
    draft: ctx.can('campaigns:write') ? null : 'You need permission to edit campaigns',
    submit: !v.requiresApproval
      ? 'Turn on approval in step 6 to use this'
      : ctx.saved?.status === 'PENDING_APPROVAL'
        ? 'Already waiting for approval'
        : ctx.saved?.approvedAt
          ? 'Already approved'
          : null,
    schedule: runBlock ?? (!instant ? 'Set a send time in step 7' : isPast(instant) ? 'The send time has passed' : null),
    start: runBlock,
  };
}
