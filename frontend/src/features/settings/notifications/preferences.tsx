'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { ErrorState, SkeletonRows } from '@/components/ui/states';
import { apiFetch, describeError } from '@/lib/api/client';
import { FormError, Section } from '../shared/section';

// Only billing and security notifications are emailed (backend email policy); security ones can
// never be muted, so they are listed locked to say why the switch does not move.
const TYPES: Array<{ type: string; label: string; detail: string; locked?: boolean }> = [
  { type: 'billing.usage_threshold', label: 'Usage warnings', detail: 'When the workspace reaches 80 and 100 percent of a monthly limit.' },
  { type: 'billing.invoice_created', label: 'New invoices', detail: 'Each invoice as it is issued.' },
  { type: 'billing.invoice_paid', label: 'Payment receipts', detail: 'When a payment succeeds.' },
  { type: 'billing.payment_failed', label: 'Failed payments', detail: 'When a charge does not go through.' },
  { type: 'billing.trial_ended', label: 'Trial ending', detail: 'When the free trial ends.' },
  { type: 'billing.subscription_cancelled', label: 'Cancellation', detail: 'When the subscription is cancelled or expires.' },
  { type: 'billing.usage_summary', label: 'Monthly usage summary', detail: 'A summary at the start of each month.' },
  { type: 'integration.error', label: 'Integration errors', detail: 'When a connected app stops syncing.' },
  { type: 'security.', label: 'Security alerts', detail: 'New sign ins, password and two step verification changes. Always sent.', locked: true },
];

const KEY = ['settings', 'notification-preferences'];

export function NotificationPreferences() {
  const queryClient = useQueryClient();
  const prefs = useQuery({ queryKey: KEY, queryFn: () => apiFetch<{ emailDisabledTypes: string[] }>('/notifications/preferences') });
  const save = useMutation({
    mutationFn: (emailDisabledTypes: string[]) => apiFetch<{ emailDisabledTypes: string[] }>('/notifications/preferences', { method: 'PUT', json: { emailDisabledTypes } }),
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey: KEY });
      const previous = queryClient.getQueryData(KEY);
      queryClient.setQueryData(KEY, { emailDisabledTypes: next });
      return { previous };
    },
    onError: (e, _v, ctx) => {
      queryClient.setQueryData(KEY, ctx?.previous);
      toast.error(describeError(e));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
  if (prefs.isPending) return <SkeletonRows rows={5} />;
  if (prefs.isError) return <ErrorState error={prefs.error} onRetry={() => prefs.refetch()} />;
  const disabled = new Set(prefs.data.emailDisabledTypes);
  // A family entry such as "billing." mutes every billing type, so it counts as off for each.
  const isOff = (type: string) => disabled.has(type) || [...disabled].some((d) => d.endsWith('.') && type.startsWith(d));
  function toggle(type: string, on: boolean) {
    const next = new Set([...disabled].filter((d) => !(d.endsWith('.') && type.startsWith(d))));
    if (on) next.delete(type);
    else next.add(type);
    // Expanding a family entry keeps its other members muted.
    for (const d of disabled) if (d.endsWith('.') && type.startsWith(d)) TYPES.filter((t) => t.type.startsWith(d) && t.type !== type).forEach((t) => next.add(t.type));
    save.mutate([...next]);
  }
  return (
    <Section id="email" title="Email" description="In app notifications are always on. Choose which ones also arrive by email, for you in this workspace.">
      <ul className="divide-y divide-rule border-y border-rule">
        {TYPES.map((t) => {
          const on = t.locked || !isOff(t.type);
          return (
            <li key={t.type} className="flex items-center gap-3 py-2.5">
              <div className="grid flex-1 gap-0.5">
                <span className="text-sm font-medium">{t.label}</span>
                <span className="text-2xs text-ink-muted">{t.detail}</span>
              </div>
              {t.locked ? <Lock className="size-3.5 text-ink-muted" aria-label="Cannot be turned off" /> : null}
              <Switch checked={on} disabled={t.locked} onCheckedChange={(v) => toggle(t.type, v)} aria-label={`Email: ${t.label}`} />
            </li>
          );
        })}
      </ul>
      <FormError message={save.error ? describeError(save.error) : null} />
    </Section>
  );
}
