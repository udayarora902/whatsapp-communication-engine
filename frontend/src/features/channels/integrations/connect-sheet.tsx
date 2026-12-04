'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { apiFetch } from '@/lib/api/client';
import { FormError } from '../shared';
import { MAPPING_EXAMPLE, PROVIDERS, type ProviderId } from './providers';

const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

function OAuthConnect({ provider }: { provider: ProviderId }) {
  const meta = PROVIDERS[provider];
  const [shop, setShop] = useState('');
  const [error, setError] = useState<string | null>(null);
  const install = useMutation({
    mutationFn: (params: string) => apiFetch<{ url: string }>(`/integrations/oauth/${meta.oauth?.slug}/install${params}`),
    // The provider's consent screen runs on its own domain and calls back to the API.
    onSuccess: ({ url }) => window.location.assign(url),
  });
  return (
    <form
     
      noValidate
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!meta.oauth?.needsShop) return install.mutate('');
        const domain = shop.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
        const full = domain.includes('.') ? domain : `${domain}.myshopify.com`;
        if (!SHOP_DOMAIN.test(full)) return setError('Enter your store address, such as kesar-naturals.myshopify.com');
        setError(null);
        install.mutate(`?shop=${encodeURIComponent(full)}`);
      }}
    >
      {meta.oauth?.needsShop ? (
        <Field label="Shop domain" hint="You will approve WhatsApp Communication Engine in Shopify admin, then return here." error={error ?? undefined}>
          <Input value={shop} onChange={(e) => setShop(e.target.value)} placeholder="kesar-naturals.myshopify.com" autoComplete="off" />
        </Field>
      ) : (
        <p className="text-sm text-ink-soft">You will choose a Google account and grant access to Sheets, then return here.</p>
      )}
      <FormError error={install.error} />
      <div><Button type="submit" variant="primary" loading={install.isPending || install.isSuccess}>Continue</Button></div>
    </form>
  );
}

function CredentialsConnect({ provider, onClose }: { provider: ProviderId; onClose: () => void }) {
  const meta = PROVIDERS[provider];
  const router = useRouter();
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, string>>({ name: meta.label });
  const [mapping, setMapping] = useState(MAPPING_EXAMPLE);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: (body: unknown) => apiFetch<{ id: string }>('/integrations', { method: 'POST', json: body }),
    onSuccess: (i) => {
      void qc.invalidateQueries({ queryKey: ['integrations'] });
      onClose();
      router.push(`/settings/integrations/${i.id}`);
    },
  });
  const submit = () => {
    const next: Record<string, string> = {};
    if (!values.name?.trim()) next.name = 'Name the connection';
    for (const f of meta.fields ?? []) {
      const v = values[f.key]?.trim() ?? '';
      if (f.required && !v) next[f.key] = `${f.label} is required`;
      else if (v && f.pattern && !f.pattern.test(v)) next[f.key] = f.message ?? 'Check this value';
    }
    let parsedMapping: unknown;
    if (meta.mapping) {
      try {
        parsedMapping = JSON.parse(mapping);
      } catch {
        next.mapping = 'The mapping must be valid JSON';
      }
    }
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    const credentials: Record<string, string> = {};
    const config: Record<string, unknown> = meta.mapping ? { mapping: parsedMapping } : {};
    for (const f of meta.fields ?? []) {
      const v = values[f.key]?.trim();
      if (!v) continue;
      if (f.target === 'config') config[f.key] = v;
      else credentials[f.key] = v;
    }
    create.mutate({ provider, name: values.name?.trim(), authType: meta.authType?.(credentials) ?? 'api_key', credentials, config });
  };
  const set = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }));
  return (
    <form noValidate className="grid gap-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <Field label="Connection name" error={errors.name}>
        <Input value={values.name ?? ''} maxLength={120} onChange={(e) => set('name', e.target.value)} />
      </Field>
      {(meta.fields ?? []).map((f) => (
        <Field key={f.key} label={f.label} hint={f.hint} error={errors[f.key]}>
          <Input
            type={f.type ?? 'text'}
            autoComplete={f.type === 'password' ? 'new-password' : 'off'}
            placeholder={f.placeholder}
            value={values[f.key] ?? ''}
            onChange={(e) => set(f.key, e.target.value)}
          />
        </Field>
      ))}
      {provider === 'GENERIC_WEBHOOK' ? (
        <Button size="sm" className="justify-self-start" onClick={() => set('token', Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join(''))}>
          Generate secret
        </Button>
      ) : null}
      {meta.mapping ? (
        <Field label="Field mapping (JSON)" hint="Dot paths into the incoming payload for event type, contact, order and payment fields." error={errors.mapping}>
          <Textarea rows={10} spellCheck={false} className="font-mono text-2xs" value={mapping} onChange={(e) => setMapping(e.target.value)} />
        </Field>
      ) : null}
      <FormError error={create.error} />
      <p className="text-2xs text-ink-muted">Secrets are stored encrypted and never shown again.</p>
      <div><Button type="submit" variant="primary" loading={create.isPending}>Connect</Button></div>
    </form>
  );
}

export function ConnectSheet({ provider, onClose }: { provider: ProviderId | null; onClose: () => void }) {
  const meta = provider ? PROVIDERS[provider] : null;
  return (
    <Sheet
      open={!!provider}
      onOpenChange={(o) => !o && onClose()}
      title={meta ? `Connect ${meta.label}` : 'Connect'}
      description={meta?.purpose}
    >
      {provider && meta?.oauth ? <OAuthConnect key={provider} provider={provider} /> : provider ? <CredentialsConnect key={provider} provider={provider} onClose={onClose} /> : <span />}
    </Sheet>
  );
}
