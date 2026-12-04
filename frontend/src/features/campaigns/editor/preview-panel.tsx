'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/states';
import { apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatNumber } from '@/lib/utils';
import { campaignKeys } from '../api';
import type { PreviewResponse, Template } from '../types';

// Placeholders shown with the field that will fill them, for edits not yet saved.
function draftBody(template: Template | undefined, mapping: Array<{ key: string; value: string }>): string | null {
  const body = template?.components?.find((c) => c.type?.toUpperCase() === 'BODY')?.text;
  if (!body) return null;
  const byKey = new Map(mapping.map((m) => [m.key, m.value.trim()]));
  return body.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (all, name: string) => byKey.get(name) || all);
}

interface Props {
  campaignId?: string;
  version: string;
  dirty: boolean;
  template?: Template;
  mapping: Array<{ key: string; value: string }>;
  ensureSaved: () => Promise<string | null>;
}

export function PreviewPanel({ campaignId, version, dirty, template, mapping, ensureSaved }: Props) {
  const { can } = useAuth();
  const [index, setIndex] = useState(0);
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState<string>();
  const preview = useQuery({
    queryKey: [...campaignKeys.preview(campaignId ?? ''), version],
    queryFn: () => apiFetch<PreviewResponse>(`/campaigns/${campaignId}/preview`, { method: 'POST', json: { sampleSize: 5 } }),
    enabled: !!campaignId,
    retry: false,
  });
  const test = useMutation({
    mutationFn: async () => {
      const id = await ensureSaved();
      if (!id) throw new Error('Fix the highlighted fields first');
      return apiFetch<{ status: string }>(`/campaigns/${id}/test`, { method: 'POST', json: { phoneE164: phone.trim() } });
    },
    onSuccess: () => toast.success(`Test message queued for ${phone.trim()}`),
    onError: (e) => setPhoneError(e instanceof Error && !('status' in e) ? e.message : describeError(e)),
  });

  const samples = preview.data?.samples ?? [];
  const sample = samples[Math.min(index, Math.max(samples.length - 1, 0))];
  const draft = draftBody(template, mapping);

  return (
    <div className="grid gap-4">
      <section aria-labelledby="preview-head" className="grid gap-2">
        <div className="flex items-baseline justify-between gap-2 border-b border-rule-strong pb-1.5">
          <h2 id="preview-head" className="run-in text-base uppercase tracking-wide">
            Preview
          </h2>
          {preview.data ? (
            <span className="text-sm tabular-nums text-ink-soft">
              {formatNumber(preview.data.estimatedRecipients)}
              {preview.data.capped ? '+' : ''} recipients
            </span>
          ) : null}
        </div>
        {!campaignId ? (
          <p className="text-sm text-ink-soft">Save the draft to see the message as a real contact will get it.</p>
        ) : preview.isPending ? (
          <Skeleton className="h-28 w-full" />
        ) : preview.isError ? (
          <p className="text-sm text-critical">{describeError(preview.error)}</p>
        ) : samples.length === 0 ? (
          <p className="text-sm text-ink-soft">Nobody in this audience can receive it yet. Check the audience in step 2.</p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 text-2xs text-ink-muted">
              <span className="truncate tabular-nums">For {sample?.phoneE164}</span>
              {samples.length > 1 ? (
                <span className="flex items-center gap-1">
                  <Button size="sm" variant="ghost" aria-label="Previous sample" disabled={index <= 0} onClick={() => setIndex((i) => i - 1)}>
                    <ChevronLeft />
                  </Button>
                  <span className="tabular-nums">
                    {Math.min(index, samples.length - 1) + 1} of {samples.length}
                  </span>
                  <Button size="sm" variant="ghost" aria-label="Next sample" disabled={index >= samples.length - 1} onClick={() => setIndex((i) => i + 1)}>
                    <ChevronRight />
                  </Button>
                </span>
              ) : null}
            </div>
            <div className="rounded-panel bg-paper-sunk p-3">
              <p data-testid="preview-body" className="max-w-prose whitespace-pre-wrap break-words rounded-panel rounded-tl-sm bg-sheet px-3 py-2 text-sm shadow-[0_1px_0_var(--color-rule)]">
                {sample?.body}
              </p>
            </div>
          </>
        )}
        {dirty && draft ? (
          <div className="grid gap-1">
            <span className="label-caps">Unsaved changes</span>
            <p className="whitespace-pre-wrap break-words text-sm text-ink-soft">{draft}</p>
          </div>
        ) : null}
      </section>
      {can('campaigns:execute') ? (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!/^\+?[\d\s()-]{8,}$/.test(phone.trim())) {
              setPhoneError('Enter a phone number with the country code');
              return;
            }
            setPhoneError(undefined);
            if (!test.isPending) test.mutate();
          }}
        >
          <Field label="Send a test to" error={phoneError} hint="Saves the draft first.">
            <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" />
          </Field>
          <div>
            <Button type="submit" size="sm" loading={test.isPending}>
              Send test
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
