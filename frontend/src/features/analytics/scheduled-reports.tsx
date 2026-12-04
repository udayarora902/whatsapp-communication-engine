'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/states';
import { Switch } from '@/components/ui/switch';
import { FormError, Section, type Paginated } from '@/features/channels/shared';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';

interface Settings {
  weekly: boolean;
  recipients: string[];
}

interface Member {
  user: { id: string; email: string; fullName: string };
  status?: string;
}

function ScheduleForm({ initial }: { initial: Settings }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [weekly, setWeekly] = useState(initial.weekly);
  const [recipients, setRecipients] = useState(new Set(initial.recipients));
  const members = useQuery({
    queryKey: ['members', 'all'],
    queryFn: () => apiFetch<Paginated<Member>>('/members?pageSize=200'),
    enabled: can('members:read'),
  });
  const save = useMutation({
    mutationFn: (body: Settings) => apiFetch<Settings>('/analytics/scheduled-reports', { method: 'PUT', json: body }),
    onSuccess: (s) => {
      qc.setQueryData(['analytics', 'scheduled-reports'], s);
      toast.success('Report schedule saved');
    },
  });
  const editable = can('analytics:export');
  const toggle = (id: string) => setRecipients((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  return (
    <form
      className="grid max-w-xl gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (weekly && recipients.size === 0) return;
        save.mutate({ weekly, recipients: [...recipients] });
      }}
    >
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={weekly} onCheckedChange={setWeekly} disabled={!editable} aria-label="Weekly email report" />
        Email a summary every Monday for the previous week
      </label>
      {weekly ? (
        <fieldset className="grid gap-1.5">
          <legend className="label-caps mb-1">Recipients</legend>
          {members.isPending && can('members:read') ? <Skeleton className="h-16 w-full" /> : null}
          {!can('members:read') ? <p className="text-sm text-ink-soft">You need permission to view members to choose recipients.</p> : null}
          {(members.data?.items ?? []).map((m) => (
            <label key={m.user.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--color-spot)]" checked={recipients.has(m.user.id)} onChange={() => toggle(m.user.id)} disabled={!editable} />
              <span>{m.user.fullName}</span>
              <span className="text-ink-muted">{m.user.email}</span>
            </label>
          ))}
          {recipients.size === 0 ? <p className="text-2xs text-ink-muted">Choose at least one recipient; with none, no report is sent.</p> : null}
        </fieldset>
      ) : null}
      <FormError error={save.error} />
      {editable ? <div><Button type="submit" loading={save.isPending}>Save schedule</Button></div> : <p className="text-2xs text-ink-muted">Changing the schedule needs the analytics export permission.</p>}
    </form>
  );
}

export function ScheduledReports() {
  const q = useQuery({ queryKey: ['analytics', 'scheduled-reports'], queryFn: () => apiFetch<Settings>('/analytics/scheduled-reports') });
  return (
    <Section title="Weekly report">
      {q.isPending ? <Skeleton className="h-10 w-full max-w-xl" /> : q.isError ? <FormError error={q.error} /> : <ScheduleForm key={`${q.data.weekly}-${q.data.recipients.join()}`} initial={q.data} />}
    </Section>
  );
}
