'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { apiFetch } from '@/lib/api/client';
import { CopyButton } from '../shared/secret';
import { Facts, FormError } from '../shared/section';
import { describeSsoError, expiringCertificates, SSO_KEY, type SsoConnection } from './types';

function Copyable({ value }: { value: string }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <code className="min-w-0 break-all font-mono text-2xs">{value}</code>
      <CopyButton value={value} />
    </span>
  );
}

export function ConnectionEntry({ connection: c }: { connection: SsoConnection }) {
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState<'enforce' | 'delete' | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: SSO_KEY });
  const update = useMutation({
    mutationFn: (patch: { enforced?: boolean; isActive?: boolean }) => apiFetch(`/sso/connections/${c.id}`, { method: 'PATCH', json: patch }),
    onSuccess: () => {
      setConfirm(null);
      toast.success('Connection updated');
      void refresh();
    },
  });
  const verify = useMutation({
    mutationFn: (domain: string) => apiFetch(`/sso/connections/${c.id}/domains/${encodeURIComponent(domain)}/verify`, { method: 'POST' }),
    onSuccess: (_d, domain) => {
      toast.success(`${domain} verified`);
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => apiFetch(`/sso/connections/${c.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setConfirm(null);
      toast.success('Connection deleted');
      void refresh();
    },
  });
  const expiring = expiringCertificates(c);
  const verifiedCount = c.domains.filter((d) => d.verified).length;

  return (
    <article className="grid gap-3 border-b border-rule pb-6" aria-label={c.name}>
      <header className="flex flex-wrap items-baseline gap-2">
        <h3 className="run-in text-lg">{c.name}</h3>
        <Badge tone="spot">{c.protocol}</Badge>
        {c.enforced ? <Badge tone="warning">enforced</Badge> : null}
        {!c.isActive ? <Badge>inactive</Badge> : null}
        <Button size="sm" variant="danger" className="ml-auto" onClick={() => setConfirm('delete')}>Delete</Button>
      </header>
      {expiring.map((cert) => (
        <BoxedListing key={cert.fingerprint} heading={cert.expiresInDays !== null && cert.expiresInDays < 0 ? 'Certificate expired' : 'Certificate expiring'}>
          The identity provider certificate {cert.fingerprint.slice(0, 16)}
          {cert.expiresInDays !== null && cert.expiresInDays < 0
            ? ' has expired. Sign ins signed with it fail until you add the new certificate.'
            : ` expires in ${cert.expiresInDays} day${cert.expiresInDays === 1 ? '' : 's'}. Add the next certificate now so sign ins keep working.`}
        </BoxedListing>
      ))}
      {(c.warnings ?? []).filter(() => expiring.length === 0).map((w) => (
        <p key={w} className="text-sm text-[oklch(0.45_0.11_65)]">{w}</p>
      ))}
      <div className="grid gap-1">
        <p className="label-caps">Domains</p>
        <ul className="divide-y divide-rule border-y border-rule">
          {c.domains.map((d) => (
            <li key={d.domain} className="grid gap-1.5 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{d.domain}</span>
                {d.verified ? <Badge tone="success">verified</Badge> : <Badge tone="warning">not verified</Badge>}
                {!d.verified ? (
                  <Button size="sm" className="ml-auto" loading={verify.isPending && verify.variables === d.domain} onClick={() => verify.mutate(d.domain)}>
                    Verify
                  </Button>
                ) : null}
              </div>
              {!d.verified ? (
                <div className="grid gap-1 text-sm text-ink-soft">
                  <span>Add this TXT record at the root of {d.domain}, then press Verify:</span>
                  <Copyable value={d.verificationRecord} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        {verify.error ? <FormError message={describeSsoError(verify.error)} /> : null}
      </div>
      <Facts
        items={
          c.protocol === 'OIDC' && c.oidc
            ? [
                ['Issuer', <span key="i" className="break-all">{c.oidc.issuer}</span>],
                ['Redirect URI', <Copyable key="r" value={c.oidc.redirectUri} />],
              ]
            : c.saml
              ? [
                  ['ACS URL', <Copyable key="a" value={c.saml.acsUrl} />],
                  ['SP entity id', <Copyable key="e" value={c.saml.spEntityId} />],
                  ...(c.saml.sloUrl ? ([['Single logout URL', <Copyable key="s" value={c.saml.sloUrl} />]] as Array<[string, React.ReactNode]>) : []),
                  ['Certificates', `${c.saml.certificates?.length ?? 0} trusted`],
                ]
              : []
        }
      />
      <div className="grid gap-2">
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={c.isActive} disabled={update.isPending} onCheckedChange={(v) => update.mutate({ isActive: v })} aria-label={`${c.name} active`} />
          {c.isActive ? 'Active: people at verified domains can sign in this way' : 'Inactive'}
        </label>
        <label className="flex items-center gap-3 text-sm">
          <Switch
            checked={c.enforced}
            disabled={update.isPending || (!c.enforced && verifiedCount === 0)}
            onCheckedChange={(v) => (v ? setConfirm('enforce') : update.mutate({ enforced: false }))}
            aria-label={`Enforce ${c.name}`}
          />
          {c.enforced ? 'Enforced: passwords are refused for these domains' : verifiedCount === 0 ? 'Enforce (verify a domain first)' : 'Not enforced: passwords still work'}
        </label>
        {update.error ? <FormError message={describeSsoError(update.error)} /> : null}
      </div>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm === 'enforce' ? 'Enforce single sign on?' : `Delete ${c.name}?`}
        body={
          confirm === 'enforce'
            ? `Everyone with an email at ${c.domains.filter((d) => d.verified).map((d) => d.domain).join(', ')} must sign in through ${c.name}. Password and Google sign in stop working for them, and if the identity provider is down they cannot get in. Test a sign in first.`
            : 'People at these domains go back to signing in with passwords. Members are not removed.'
        }
        confirmLabel={confirm === 'enforce' ? 'Enforce' : 'Delete connection'}
        pending={update.isPending || remove.isPending}
        onConfirm={() => (confirm === 'enforce' ? update.mutate({ enforced: true }) : remove.mutate())}
      />
    </article>
  );
}
