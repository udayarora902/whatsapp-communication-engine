'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { apiFetch } from '@/lib/api/client';
import { useRoles } from '../team/api';
import { FormError } from '../shared/section';
import { describeSsoError, splitPem, type SsoConnection } from './types';

const httpsUrl = z.string().trim().url('Enter a full URL').refine((v) => v.startsWith('https://'), 'Must start with https://');
const optionalHttps = z.string().trim().refine((v) => !v || /^https:\/\/\S+$/.test(v), 'Must start with https://');

const schema = z
  .object({
    protocol: z.enum(['OIDC', 'SAML']),
    name: z.string().trim().min(1, 'Name the connection, for example Okta').max(120),
    domains: z.string().trim().min(1, 'Add at least one email domain'),
    defaultRoleKey: z.string().min(2),
    issuer: z.string().trim(),
    clientId: z.string().trim(),
    clientSecret: z.string(),
    idpEntityId: z.string().trim(),
    idpSsoUrl: z.string().trim(),
    certificates: z.string(),
    idpSloUrl: optionalHttps,
    emailAttribute: z.string().trim().max(255),
  })
  .superRefine((v, ctx) => {
    const need = (field: keyof typeof v, message: string) => {
      if (!String(v[field]).trim()) ctx.addIssue({ code: 'custom', path: [field], message });
    };
    if (v.protocol === 'OIDC') {
      if (!z.string().url().safeParse(v.issuer).success) ctx.addIssue({ code: 'custom', path: ['issuer'], message: 'Enter the issuer URL' });
      need('clientId', 'Enter the client id');
      need('clientSecret', 'Enter the client secret');
    } else {
      need('idpEntityId', 'Enter the identity provider entity id');
      const sso = httpsUrl.safeParse(v.idpSsoUrl);
      if (!sso.success) ctx.addIssue({ code: 'custom', path: ['idpSsoUrl'], message: sso.error.issues[0]?.message ?? 'Invalid URL' });
      const certs = splitPem(v.certificates);
      if (certs.length === 0 || certs.length > 5 || certs.some((c) => c.length < 100))
        ctx.addIssue({ code: 'custom', path: ['certificates'], message: 'Paste one to five PEM certificates from your identity provider' });
    }
  });
type Values = z.infer<typeof schema>;

const DEFAULTS: Values = {
  protocol: 'SAML', name: '', domains: '', defaultRoleKey: 'read_only', issuer: '', clientId: '', clientSecret: '',
  idpEntityId: '', idpSsoUrl: '', certificates: '', idpSloUrl: '', emailAttribute: '',
};

function toBody(v: Values) {
  const base = {
    protocol: v.protocol,
    name: v.name,
    domains: v.domains.split(/[\s,]+/).map((d) => d.trim().toLowerCase()).filter(Boolean),
    defaultRoleKey: v.defaultRoleKey,
  };
  if (v.protocol === 'OIDC') return { ...base, oidc: { issuer: v.issuer, clientId: v.clientId, clientSecret: v.clientSecret } };
  return {
    ...base,
    saml: {
      idpEntityId: v.idpEntityId,
      idpSsoUrl: v.idpSsoUrl,
      idpCertificates: splitPem(v.certificates),
      idpSloUrl: v.idpSloUrl || undefined,
      emailAttribute: v.emailAttribute || undefined,
    },
  };
}

export function SsoCreateSheet({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (c: SsoConnection) => void }) {
  const roles = useRoles();
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: DEFAULTS });
  const protocol = useWatch({ control: form.control, name: 'protocol' });
  const create = useMutation({
    mutationFn: (v: Values) => apiFetch<SsoConnection>('/sso/connections', { method: 'POST', json: toBody(v) }),
    onSuccess: (c) => {
      form.reset(DEFAULTS);
      onOpenChange(false);
      onCreated(c);
    },
  });
  const e = form.formState.errors;
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="New single sign on connection"
      description="People with an email at these domains sign in through your identity provider. Nothing is enforced until you turn it on."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" form="sso-form" variant="primary" loading={create.isPending}>Create connection</Button>
        </>
      }
    >
      <form id="sso-form" onSubmit={form.handleSubmit((v) => create.mutate(v))} className="grid gap-4" noValidate>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Protocol">
            <Select {...form.register('protocol')}>
              <option value="SAML">SAML 2.0</option>
              <option value="OIDC">OpenID Connect</option>
            </Select>
          </Field>
          <Field label="Name" error={e.name?.message}>
            <Input placeholder="Okta" {...form.register('name')} />
          </Field>
        </div>
        <Field label="Email domains" hint="Separate several with commas. Each must be verified with a DNS record before it routes sign ins." error={e.domains?.message}>
          <Input placeholder="brand.com, brand.in" {...form.register('domains')} />
        </Field>
        <Field label="Role for new people" hint="Given to someone signing in for the first time.">
          <Select {...form.register('defaultRoleKey')}>
            {(roles.data ?? [{ id: 'ro', key: 'read_only', name: 'Read-only user' }]).filter((r) => r.key !== 'owner').map((r) => (
              <option key={r.id} value={r.key}>{r.name}</option>
            ))}
          </Select>
        </Field>
        {protocol === 'OIDC' ? (
          <>
            <Field label="Issuer URL" error={e.issuer?.message}><Input placeholder="https://brand.okta.com" {...form.register('issuer')} /></Field>
            <Field label="Client id" error={e.clientId?.message}><Input {...form.register('clientId')} /></Field>
            <Field label="Client secret" hint="Stored encrypted and never shown again." error={e.clientSecret?.message}>
              <Input type="password" autoComplete="off" {...form.register('clientSecret')} />
            </Field>
          </>
        ) : (
          <>
            <Field label="Identity provider entity id" error={e.idpEntityId?.message}><Input {...form.register('idpEntityId')} /></Field>
            <Field label="Sign in URL (SSO, HTTP-Redirect)" error={e.idpSsoUrl?.message}><Input placeholder="https://" {...form.register('idpSsoUrl')} /></Field>
            <Field label="Signing certificates" hint="Paste the PEM text. Add the next certificate here too during a rollover; any one that is valid is accepted." error={e.certificates?.message}>
              <Textarea className="min-h-32 font-mono text-2xs" placeholder="-----BEGIN CERTIFICATE-----" {...form.register('certificates')} />
            </Field>
            <Field label="Sign out URL (optional)" hint="Enables single logout through your identity provider." error={e.idpSloUrl?.message}>
              <Input placeholder="https://" {...form.register('idpSloUrl')} />
            </Field>
            <Field label="Email attribute (optional)" hint="Only when the email is not the NameID.">
              <Input {...form.register('emailAttribute')} />
            </Field>
          </>
        )}
        <FormError message={create.error ? describeSsoError(create.error) : null} />
      </form>
    </Sheet>
  );
}
