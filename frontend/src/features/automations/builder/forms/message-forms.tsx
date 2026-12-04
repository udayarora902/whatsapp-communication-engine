'use client';

import Link from 'next/link';
import { useAuth } from '@/lib/auth/auth-context';
import { useChannels } from '../../api';
import { CheckInput, ListInput, SelectInput, TEMPLATE_HINT, TextInput, type FormProps } from './fields';

interface TemplateConfig {
  name?: string;
  language?: string;
  variables?: string[];
  quickReplyPayloads?: string[];
}

export function ChannelSelect({ value, onChange, error }: { value: unknown; onChange: (v: string) => void; error?: string }) {
  const { can } = useAuth();
  const channels = useChannels(can('channels:read'));
  const options = (channels.data ?? []).map((c) => ({ value: c.id, label: `${c.name}${c.status === 'CONNECTED' ? '' : ` (${c.status.toLowerCase()})`}` }));
  const hint = channels.isError
    ? 'Numbers did not load. Paste a channel id instead.'
    : channels.data && options.length === 0
      ? <>No WhatsApp number yet. <Link className="underline" href="/settings/channels">Connect one</Link> first.</>
      : undefined;
  if (!can('channels:read') || channels.isError) {
    return <TextInput label="Send from (channel id)" value={value} onChange={onChange} error={error} hint={hint} />;
  }
  return <SelectInput label="Send from" value={value} onChange={onChange} options={options} error={error} hint={hint} placeholder={channels.isPending ? 'Loading numbers' : 'Choose a number'} />;
}

export function SendMessageForm({ config, set, errors }: FormProps) {
  const template = (config.template ?? {}) as TemplateConfig;
  const setTemplate = (patch: Partial<TemplateConfig>) => {
    const next: TemplateConfig = { ...template, ...patch };
    for (const k of Object.keys(next) as Array<keyof TemplateConfig>) if (next[k] === undefined || next[k] === '') delete next[k];
    set({ template: next });
  };
  return (
    <div className="grid gap-3">
      <ChannelSelect value={config.channelId} onChange={(v) => set({ channelId: v })} error={errors.channelId} />
      <SelectInput
        label="Message"
        value={config.type}
        onChange={(v) => set(v === 'TEXT' ? { type: 'TEXT', template: undefined, text: config.text ?? '' } : { type: 'TEMPLATE', text: undefined, template: { name: '', language: 'en' } })}
        options={[
          { value: 'TEXT', label: 'Free text (inside the 24 hour window)' },
          { value: 'TEMPLATE', label: 'Approved template' },
        ]}
        hint={config.type === 'TEXT' ? 'Free text only reaches customers who wrote to you in the last 24 hours. Use a template otherwise.' : undefined}
      />
      {config.type === 'TEMPLATE' ? (
        <>
          <TextInput label="Template name" value={template.name} onChange={(v) => setTemplate({ name: v })} error={errors['template.name']} placeholder="order_confirmation" />
          <TextInput label="Language" value={template.language} onChange={(v) => setTemplate({ language: v })} error={errors['template.language']} placeholder="en" />
          <ListInput label="Variables" value={template.variables} onChange={(v) => setTemplate({ variables: v })} error={errors['template.variables']} hint={`In order, one per line. ${TEMPLATE_HINT}`} />
          <ListInput label="Quick reply payloads" value={template.quickReplyPayloads} onChange={(v) => setTemplate({ quickReplyPayloads: v })} error={errors['template.quickReplyPayloads']} hint="Optional. Ids for the template's buttons, in order, so a Wait for reply step can match them." />
        </>
      ) : (
        <TextInput label="Text" multiline value={config.text} onChange={(v) => set({ text: v })} error={errors.text} hint={TEMPLATE_HINT} />
      )}
      <CheckInput label="Track links" checked={config.trackLinks === true} onChange={(v) => set({ trackLinks: v || undefined })} hint="Rewrites URLs into short links so clicks and orders are attributed." />
    </div>
  );
}

export function NotifyForm({ config, set, errors }: FormProps) {
  return (
    <div className="grid gap-3">
      <TextInput label="Title" value={config.title} onChange={(v) => set({ title: v })} error={errors.title} />
      <TextInput label="Body" multiline value={config.body} onChange={(v) => set({ body: v })} error={errors.body} hint={TEMPLATE_HINT} />
      <TextInput label="Member id" value={config.userId} onChange={(v) => set({ userId: v })} error={errors.userId} hint="Optional. Leave empty to notify the workspace." />
    </div>
  );
}
