'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/states';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { useCreateChannel, type EvolutionQr } from '../api';
import { FormError } from '../shared';

export const EVOLUTION_RISK =
  'Evolution connects through WhatsApp Web, not the official Business API. Meta can ban the number without notice, templates and interactive messages are unavailable, and the phone must stay online.';

interface OrgSettings {
  settings?: { channels?: { evolutionEnabled?: boolean } };
}

// The option appears only when a platform admin enabled it for this workspace; the API checks again.
export function useEvolutionAllowed(): boolean {
  const { organization, can } = useAuth();
  const org = useQuery({
    queryKey: ['organization', organization?.id],
    queryFn: () => apiFetch<OrgSettings>(`/organizations/${organization?.id}`),
    enabled: !!organization && can('org:read'),
    staleTime: 60_000,
  });
  return org.data?.settings?.channels?.evolutionEnabled === true;
}

function qrSrc(base64: string): string {
  return base64.startsWith('data:') ? base64 : `data:image/png;base64,${base64}`;
}

export function EvolutionQrView({ channelId, initial }: { channelId: string; initial?: EvolutionQr }) {
  const qr = useQuery({
    queryKey: ['channels', channelId, 'qr'],
    queryFn: () => apiFetch<EvolutionQr>(`/channels/${channelId}/qr`),
    initialData: initial,
    // QR codes rotate roughly every 20 seconds until the phone scans one.
    refetchInterval: (q) => (q.state.data?.status === 'CONNECTED' ? false : 5_000),
  });
  if (qr.isPending) return <Skeleton className="size-56" />;
  if (qr.isError) return <FormError error={qr.error} />;
  if (qr.data.status === 'CONNECTED') {
    return (
      <p className="text-sm">
        Paired. <Link className="text-spot underline" href={`/settings/channels/${channelId}`}>Open the channel</Link>
      </p>
    );
  }
  return (
    <div className="grid justify-items-start gap-2">
      {qr.data.base64 ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={qrSrc(qr.data.base64)} alt="Pairing QR code. Scan it from WhatsApp, Linked devices." className="size-56 border border-rule bg-sheet p-2" />
      ) : (
        <p className="text-sm text-ink-soft">Waiting for a QR code from the Evolution server.</p>
      )}
      {qr.data.pairingCode ? <p className="text-sm">Or enter pairing code <span className="font-semibold tabular-nums tracking-widest">{qr.data.pairingCode}</span></p> : null}
      <p className="text-2xs text-ink-muted">On the phone: WhatsApp, Settings, Linked devices, Link a device. This page refreshes the code automatically.</p>
    </div>
  );
}

export function EvolutionConnect() {
  const [name, setName] = useState('');
  const [ack, setAck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = useCreateChannel<{ name: string; acknowledgeUnofficial: true }>('/evolution');

  if (create.data) {
    return (
      <div className="grid gap-3">
        <EvolutionQrView channelId={create.data.id} initial={create.data.qr} />
        <Link href={`/settings/channels/${create.data.id}`} className={buttonVariants({ variant: 'secondary', size: 'sm' })}>Go to channel</Link>
      </div>
    );
  }
  return (
    <form
      noValidate
      className="grid max-w-xl gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return setError('Name the channel');
        if (!ack) return setError('Confirm that you accept the risk');
        setError(null);
        create.mutate({ name: name.trim(), acknowledgeUnofficial: true });
      }}
    >
      <p className="max-w-[65ch] border-l-2 border-warning pl-3 text-sm">
        <span className="run-in uppercase tracking-wide">Unofficial connection. </span>
        {EVOLUTION_RISK}
      </p>
      <Field label="Channel name">
        <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      </Field>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-spot)]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
        I understand this number may be banned and accept the risk.
      </label>
      {error ? <p role="alert" className="text-sm text-critical">{error}</p> : null}
      <FormError error={create.error} />
      <div>
        <Button type="submit" loading={create.isPending}>Create and show QR</Button>
      </div>
    </form>
  );
}
