'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatNumber } from '@/lib/utils';
import { useApprovedTemplates } from '../api';
import type { Campaign } from '../types';

const AUDIENCES = [
  ['not_read', 'Did not read it'],
  ['not_clicked', 'Did not click'],
  ['not_replied', 'Did not reply'],
  ['not_converted', 'Did not buy'],
  ['read', 'Read it'],
  ['clicked', 'Clicked'],
  ['replied', 'Replied'],
  ['converted', 'Bought'],
  ['delivered', 'Got it'],
] as const;

// A follow up campaign for people who did (or did not) engage with this one. It is created as a
// draft on the same number, so it can be reviewed before anything is sent.
export function RetargetPanel({ campaign }: { campaign: Campaign }) {
  const { can } = useAuth();
  const router = useRouter();
  const [audience, setAudience] = useState<string>('not_read');
  const [name, setName] = useState(`${campaign.name}: follow up`.slice(0, 120));
  const [templateId, setTemplateId] = useState(campaign.templateId ?? '');
  const [nameError, setNameError] = useState<string>();
  const templates = useApprovedTemplates(campaign.channelId);
  const preview = useQuery({
    queryKey: ['campaigns', 'retarget', campaign.id, audience],
    queryFn: () => apiFetch<{ count: number; capped: boolean }>(`/campaigns/${campaign.id}/retarget/preview?audience=${audience}`),
  });
  const create = useMutation({
    mutationFn: () =>
      apiFetch<Campaign>(`/campaigns/${campaign.id}/retarget`, {
        method: 'POST',
        json: { audience, name: name.trim(), templateId: templateId || undefined, variableMapping: templateId && templateId === campaign.templateId ? campaign.variableMapping : undefined },
      }),
    onSuccess: (draft) => router.push(`/campaigns/${draft.id}/edit`),
  });
  const count = preview.data?.count ?? 0;

  return (
    <section aria-labelledby="retarget-head" className="grid gap-3">
      <h2 id="retarget-head" className="run-in border-b border-rule-strong pb-1.5 text-base uppercase tracking-wide">
        Retarget
      </h2>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
        <Field label="Who">
          <Select value={audience} onChange={(e) => setAudience(e.target.value)}>
            {AUDIENCES.map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Template">
          <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">Choose later</option>
            {templates.data?.items.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.language})
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-0.5 pb-1 sm:text-right" aria-live="polite">
          <span className="label-caps">Would reach</span>
          <output data-testid="retarget-count" className="text-xl font-semibold tabular-nums">
            {preview.isPending ? '...' : preview.isError ? 'unknown' : `${formatNumber(count)}${preview.data?.capped ? '+' : ''}`}
          </output>
        </div>
      </div>
      {can('campaigns:write') ? (
        <form
          className="flex flex-wrap items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return setNameError('Name the follow up');
            setNameError(undefined);
            if (!create.isPending) create.mutate();
          }}
        >
          <Field label="Name of the follow up" error={nameError} className="min-w-0 flex-1 basis-64">
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Button type="submit" className="mt-6" loading={create.isPending} disabled={count === 0 && !preview.isPending}>
            Create draft
          </Button>
        </form>
      ) : null}
      {count === 0 && preview.isSuccess ? <p className="text-sm text-ink-muted">Nobody matches this yet. Engagement keeps arriving for a few days after sending.</p> : null}
      {create.isError ? (
        <p role="alert" className="text-sm text-critical">
          {describeError(create.error)}
        </p>
      ) : null}
      {preview.isError ? <p className="text-sm text-critical">{describeError(preview.error)}</p> : null}
    </section>
  );
}
