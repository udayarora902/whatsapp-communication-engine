'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatDateTime } from '@/lib/utils';
import { fetchTemplates } from './api';
import type { Template } from './types';
import { useSendReply } from './use-send';

const PLACEHOLDER = /\{\{\s*([\w.]+)\s*\}\}/g;

function bodyOf(t: Template): string {
  return t.components.find((c) => c.type.toUpperCase() === 'BODY')?.text ?? '';
}

function variablesOf(t: Template): string[] {
  return [...new Set(Array.from(bodyOf(t).matchAll(PLACEHOLDER), (m) => m[1] ?? ''))];
}

// Media headers need an upload the inbox does not collect, so those templates are left to campaigns.
function sendable(t: Template): boolean {
  const header = t.components.find((c) => c.type.toUpperCase() === 'HEADER');
  return !header || !header.format || header.format.toUpperCase() === 'TEXT';
}

export function TemplateComposer({ conversationId, channelId, lastInboundAt }: { conversationId: string; channelId: string; lastInboundAt: string | null }) {
  const { can } = useAuth();
  const templates = useQuery({
    queryKey: ['inbox', 'templates', channelId],
    queryFn: () => fetchTemplates(channelId),
    enabled: can('templates:read'),
    staleTime: 120_000,
  });
  const send = useSendReply(conversationId);
  const [templateId, setTemplateId] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);

  const usable = useMemo(() => (templates.data?.items ?? []).filter(sendable), [templates.data]);
  const selected = usable.find((t) => t.id === templateId) ?? null;
  const vars = selected ? variablesOf(selected) : [];
  const missing = vars.filter((v) => !values[v]?.trim());
  const preview = selected ? bodyOf(selected).replace(PLACEHOLDER, (_, name: string) => values[name]?.trim() || `{{${name}}}`) : '';

  const submit = () => {
    setTouched(true);
    if (!selected || missing.length > 0 || send.isPending) return;
    send.mutate(
      {
        type: 'TEMPLATE',
        template: {
          name: selected.name,
          language: selected.language,
          components: vars.length ? [{ type: 'body', parameters: vars.map((v) => ({ type: 'text', value: (values[v] ?? '').trim() })) }] : undefined,
        },
        idempotencyKey: crypto.randomUUID(),
      },
      {
        onSuccess: () => {
          setTemplateId('');
          setValues({});
          setTouched(false);
        },
      },
    );
  };

  return (
    <div className="grid gap-2.5" data-testid="template-composer">
      <div role="note" className="border-l-2 border-warning bg-warning-tint/70 px-3 py-2 text-sm text-ink">
        <p className="font-semibold">The 24 hour reply window is closed</p>
        <p className="text-ink-soft">
          WhatsApp only allows free text within 24 hours of the customer&apos;s last message
          {lastInboundAt ? ` (${formatDateTime(lastInboundAt)})` : ''}. Send an approved template to restart the conversation.
        </p>
      </div>
      {!can('templates:read') ? (
        <p className="text-sm text-ink-soft">You need template access to send one. Ask an admin for it.</p>
      ) : templates.isPending ? (
        <p className="text-sm text-ink-muted" role="status">Loading approved templates</p>
      ) : templates.isError ? (
        <p className="text-sm text-critical" role="alert">
          Templates did not load. <Button variant="link" size="sm" onClick={() => void templates.refetch()}>Try again</Button>
        </p>
      ) : usable.length === 0 ? (
        <p className="text-sm text-ink-soft">
          No approved templates for this number yet. <Link href="/templates" className="text-spot underline">Create one</Link> and send it once Meta approves it.
        </p>
      ) : (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label className="grid gap-1">
            <span className="text-sm font-medium">Template</span>
            <Select value={templateId} onChange={(e) => { setTemplateId(e.target.value); setValues({}); setTouched(false); }}>
              <option value="">Choose an approved template</option>
              {usable.map((t) => (
                <option key={t.id} value={t.id}>{t.name} ({t.language})</option>
              ))}
            </Select>
          </label>
          {vars.map((v) => (
            <label key={v} className="grid gap-1">
              <span className="text-sm font-medium">Variable {v}</span>
              <Input
                value={values[v] ?? ''}
                maxLength={1024}
                aria-invalid={touched && !values[v]?.trim() ? true : undefined}
                onChange={(e) => setValues((prev) => ({ ...prev, [v]: e.target.value }))}
              />
            </label>
          ))}
          {selected ? <p className="whitespace-pre-wrap rounded-control bg-paper-sunk px-3 py-2 text-sm [overflow-wrap:anywhere]">{preview}</p> : null}
          {touched && !selected ? <p className="text-2xs font-medium text-critical" role="alert">Choose a template first.</p> : null}
          {touched && selected && missing.length > 0 ? <p className="text-2xs font-medium text-critical" role="alert">Fill every variable before sending.</p> : null}
          {send.isError ? <p className="text-2xs font-medium text-critical" role="alert">{describeError(send.error)}</p> : null}
          <Button type="submit" variant="primary" className="justify-self-end" loading={send.isPending}>
            Send template
          </Button>
        </form>
      )}
    </div>
  );
}
