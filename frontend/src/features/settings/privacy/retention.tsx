'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { apiFetch, describeError } from '@/lib/api/client';
import { formatNumber } from '@/lib/utils';
import { FormError, Section } from '../shared/section';

interface RetentionView {
  messagesDays: number;
  messagesDaysOverride: number | null;
  bounds: { messagesDays: { min: number; max: number } };
}

const KEY = ['settings', 'retention'];

export function RetentionSettings() {
  const queryClient = useQueryClient();
  const data = useQuery({ queryKey: KEY, queryFn: () => apiFetch<RetentionView>('/settings/retention') });
  if (data.isPending) return <Skeleton className="h-24 w-full max-w-md" />;
  if (data.isError) return <ErrorState error={data.error} onRetry={() => data.refetch()} />;
  // Keyed by the saved value so the input resets after a save or a reset to the default.
  const view = data.data;
  return <RetentionForm key={`${view.messagesDays}-${view.messagesDaysOverride}`} view={view} onSaved={() => queryClient.invalidateQueries({ queryKey: KEY })} />;
}

function RetentionForm({ view, onSaved }: { view: RetentionView; onSaved: () => void }) {
  const [days, setDays] = useState(String(view.messagesDaysOverride ?? view.messagesDays));
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (messagesDays: number | null) => apiFetch<RetentionView>('/settings/retention', { method: 'PUT', json: { messagesDays } }),
    onSuccess: () => {
      toast.success('Retention saved');
      onSaved();
    },
  });
  const { min, max } = view.bounds.messagesDays;
  function submit(e: FormEvent) {
    e.preventDefault();
    const n = Number(days);
    if (!Number.isInteger(n) || n < min || n > max) return setError(`Enter whole days between ${formatNumber(min)} and ${formatNumber(max)}`);
    setError(null);
    save.mutate(n);
  }
  return (
    <Section
      id="retention"
      title="Message retention"
      description="Messages and delivery events older than this are deleted every night. Shorter keeps less personal data; you cannot get deleted messages back."
    >
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2" noValidate>
        <Field label="Keep messages for (days)" error={error ?? undefined} className="w-56">
          <Input type="number" inputMode="numeric" min={min} max={max} value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" loading={save.isPending} className={error ? 'mb-5' : undefined}>Save</Button>
        {view.messagesDaysOverride !== null ? (
          <Button variant="ghost" onClick={() => save.mutate(null)} disabled={save.isPending} className={error ? 'mb-5' : undefined}>
            Use platform default
          </Button>
        ) : null}
      </form>
      <p className="text-sm text-ink-soft">
        {view.messagesDaysOverride === null
          ? `Using the platform default of ${formatNumber(view.messagesDays)} days.`
          : `Custom: ${formatNumber(view.messagesDaysOverride)} days.`}
      </p>
      <FormError message={save.error ? describeError(save.error) : null} />
    </Section>
  );
}
