'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { apiFetch, describeError } from '@/lib/api/client';
import { FormError } from '../shared/section';

// Mirrors API_KEY_SCOPES in the backend permission catalog; the API rejects anything else.
export const API_KEY_SCOPES = [
  'contacts:read', 'contacts:write', 'messages:send', 'messages:read', 'campaigns:read', 'campaigns:write',
  'campaigns:execute', 'automations:read', 'automations:write', 'inbox:read', 'inbox:write', 'templates:read',
  'webhooks:manage', 'analytics:read', 'growth:read', 'catalog:read', 'catalog:manage',
];

export interface ApiKeyView {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  rateLimitPerMinute: number;
  allowedIps: string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

const IP = /^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f:]+)(\/\d{1,3})?$/i;

const schema = z.object({
  name: z.string().trim().min(1, 'Name the key after the system that uses it').max(80),
  scopes: z.array(z.string()).min(1, 'Choose at least one scope'),
  ips: z.string().refine((v) => splitIps(v).every((ip) => IP.test(ip)), 'Each line must be an IP address or CIDR range').refine((v) => splitIps(v).length <= 50, 'At most 50 entries'),
  rateLimitPerMinute: z.coerce.number<string | number>().int('Whole numbers only').min(10, 'At least 10').max(10000, 'At most 10,000'),
  expiresAt: z.string().optional(),
});
type Values = z.infer<typeof schema>;

function splitIps(value: string): string[] {
  return value.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
}

export function ApiKeySheet({
  apiKey,
  open,
  onOpenChange,
  onSaved,
}: {
  apiKey: ApiKeyView | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onSaved: (result: { secret?: string }) => void;
}) {
  const editing = !!apiKey;
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { name: '', scopes: ['contacts:read'], ips: '', rateLimitPerMinute: 600, expiresAt: '' },
  });
  useEffect(() => {
    if (!open) return;
    form.reset(
      apiKey
        ? { name: apiKey.name, scopes: apiKey.scopes, ips: apiKey.allowedIps.join('\n'), rateLimitPerMinute: apiKey.rateLimitPerMinute, expiresAt: '' }
        : { name: '', scopes: ['contacts:read'], ips: '', rateLimitPerMinute: 600, expiresAt: '' },
    );
  }, [open, apiKey, form]);
  const scopes = new Set(useWatch({ control: form.control, name: 'scopes' }));
  const save = useMutation({
    mutationFn: (v: Values): Promise<{ secret?: string }> => {
      const body = { name: v.name, scopes: v.scopes, allowedIps: splitIps(v.ips), rateLimitPerMinute: v.rateLimitPerMinute };
      if (editing) return apiFetch<ApiKeyView>(`/api-keys/${apiKey.id}`, { method: 'PATCH', json: body }).then(() => ({}));
      const expiresAt = v.expiresAt ? new Date(`${v.expiresAt}T23:59:59`).toISOString() : undefined;
      return apiFetch<{ apiKey: ApiKeyView; secret: string }>('/api-keys', { method: 'POST', json: { ...body, expiresAt } });
    },
    onSuccess: (res) => {
      onOpenChange(false);
      onSaved({ secret: res.secret });
    },
  });
  function toggle(scope: string, on: boolean) {
    const next = new Set(scopes);
    if (on) next.add(scope);
    else next.delete(scope);
    form.setValue('scopes', [...next], { shouldValidate: form.formState.isSubmitted });
  }
  const errors = form.formState.errors;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? `Edit ${apiKey.name}` : 'New API key'}
      description={editing ? 'Changes apply to the next request made with this key.' : 'The secret is shown once after you create the key.'}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="api-key-form" variant="primary" loading={save.isPending}>{editing ? 'Save key' : 'Create key'}</Button>
        </>
      }
    >
      <form id="api-key-form" onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-4" noValidate>
        <Field label="Name" hint="For example: Shopify sync, Data warehouse." error={errors.name?.message}>
          <Input {...form.register('name')} />
        </Field>
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 text-sm font-medium">Scopes</legend>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1">
            {API_KEY_SCOPES.map((s) => (
              <label key={s} className="inline-flex items-center gap-1.5 font-mono text-sm">
                <input type="checkbox" className="size-4 accent-spot" checked={scopes.has(s)} onChange={(e) => toggle(s, e.target.checked)} />
                {s}
              </label>
            ))}
          </div>
          <FormError message={errors.scopes?.message} />
        </fieldset>
        <Field label="Allowed IP addresses" hint="One address or CIDR range per line. Leave empty to allow any address." error={errors.ips?.message}>
          <Textarea className="font-mono" placeholder={'203.0.113.10\n10.0.0.0/8'} {...form.register('ips')} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Requests per minute" error={errors.rateLimitPerMinute?.message}>
            <Input type="number" min={10} max={10000} {...form.register('rateLimitPerMinute')} />
          </Field>
          {editing ? null : (
            <Field label="Expires on" hint="Optional. The key stops working after this day.">
              <Input type="date" min={today} {...form.register('expiresAt')} />
            </Field>
          )}
        </div>
        <FormError message={save.error ? describeError(save.error) : null} />
      </form>
    </Sheet>
  );
}
