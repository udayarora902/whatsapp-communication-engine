'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/states';
import { Switch } from '@/components/ui/switch';
import { apiFetch, describeError } from '@/lib/api/client';
import { FormError } from '../shared/section';

export interface WebhookView {
  id: string;
  url: string;
  events: string[];
  isActive: boolean;
  description: string | null;
  failureCount: number;
  lastDeliveredAt: string | null;
  disabledAt: string | null;
  createdAt: string;
  customHeaderNames?: string[];
}

interface EventCatalog {
  events: Array<{ type: string; description: string }>;
}

export function useEventCatalog() {
  return useQuery({ queryKey: ['settings', 'webhook-events'], queryFn: () => apiFetch<EventCatalog>('/developer/events'), staleTime: Infinity });
}

const schema = z.object({
  url: z
    .string()
    .trim()
    .url('Enter a full URL starting with https://')
    .max(2048)
    .refine((v) => v.startsWith('https://'), 'Webhooks are only sent over https'),
  description: z.string().trim().max(255).optional(),
  events: z.array(z.string()).min(1, 'Choose at least one event'),
  isActive: z.boolean(),
});
type Values = z.infer<typeof schema>;

export function WebhookSheet({
  webhook,
  open,
  onOpenChange,
  onSaved,
}: {
  webhook: WebhookView | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onSaved: (secret?: string) => void;
}) {
  const editing = !!webhook;
  const catalog = useEventCatalog();
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { url: '', description: '', events: [], isActive: true } });
  useEffect(() => {
    if (!open) return;
    form.reset(
      webhook
        ? { url: webhook.url, description: webhook.description ?? '', events: webhook.events, isActive: webhook.isActive }
        : { url: '', description: '', events: [], isActive: true },
    );
  }, [open, webhook, form]);
  const events = new Set(useWatch({ control: form.control, name: 'events' }));
  const isActive = useWatch({ control: form.control, name: 'isActive' });
  const save = useMutation({
    mutationFn: async (v: Values): Promise<string | undefined> => {
      const body = { url: v.url, events: v.events, description: v.description || undefined };
      if (editing) {
        await apiFetch(`/webhooks/subscriptions/${webhook.id}`, { method: 'PATCH', json: { ...body, isActive: v.isActive } });
        return undefined;
      }
      const res = await apiFetch<{ secret: string }>('/webhooks/subscriptions', { method: 'POST', json: body });
      return res.secret;
    },
    onSuccess: (secret) => {
      onOpenChange(false);
      onSaved(secret);
    },
  });
  function toggle(type: string, on: boolean) {
    const next = new Set(events);
    if (on) next.add(type);
    else next.delete(type);
    form.setValue('events', [...next], { shouldValidate: form.formState.isSubmitted });
  }
  const errors = form.formState.errors;
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? 'Edit webhook' : 'New webhook'}
      description="WhatsApp Communication Engine POSTs a signed JSON body to this URL when the chosen events happen."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="webhook-form" variant="primary" loading={save.isPending}>{editing ? 'Save webhook' : 'Create webhook'}</Button>
        </>
      }
    >
      <form id="webhook-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4" noValidate>
        <Field label="Endpoint URL" hint="Must be https and reachable from the internet." error={errors.url?.message}>
          <Input type="url" placeholder="https://example.com/hooks/whatsapp-communication-engine" className="font-mono" {...form.register('url')} />
        </Field>
        <Field label="Description">
          <Input placeholder="Order sync" {...form.register('description')} />
        </Field>
        {editing ? (
          <label className="flex items-center gap-3 text-sm">
            <Switch checked={isActive} onCheckedChange={(v) => form.setValue('isActive', v)} aria-label="Webhook active" />
            {isActive ? 'Active: deliveries are sent' : 'Paused: no deliveries are sent'}
          </label>
        ) : null}
        <fieldset className="grid gap-1">
          <legend className="mb-1 text-sm font-medium">Events</legend>
          {catalog.isPending ? <Skeleton className="h-32 w-full" /> : null}
          {catalog.isError ? <FormError message={describeError(catalog.error)} /> : null}
          <div className="divide-y divide-rule border-y border-rule">
            {catalog.data?.events.map((e) => (
              <label key={e.type} className="flex items-start gap-2 py-1.5 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 accent-spot" checked={events.has(e.type)} onChange={(ev) => toggle(e.type, ev.target.checked)} />
                <span className="grid">
                  <span className="font-mono">{e.type}</span>
                  {e.description ? <span className="text-2xs text-ink-muted">{e.description}</span> : null}
                </span>
              </label>
            ))}
          </div>
          <FormError message={errors.events?.message} />
        </fieldset>
        <FormError message={save.error ? describeError(save.error) : null} />
      </form>
    </Sheet>
  );
}
