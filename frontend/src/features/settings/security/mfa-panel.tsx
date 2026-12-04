'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { apiFetch, describeError } from '@/lib/api/client';
import { formatDateTime } from '@/lib/utils';
import { CopyButton } from '../shared/secret';
import { Facts, FormError, Section } from '../shared/section';
import { MfaManage, SIX_DIGITS } from './mfa-manage';
import { QrCode } from './qr-code';
import { RecoveryCodes } from './recovery-codes';

export interface MfaStatus {
  enabled: boolean;
  enabledAt: string | null;
  pendingSetup: boolean;
  recoveryCodesRemaining: number;
}

export const MFA_KEY = ['settings', 'mfa'];

function groupSecret(secret: string): string {
  return secret.replace(/(.{4})/g, '$1 ').trim();
}

function EnrolForm({ setup, onEnabled }: { setup: { secret: string; otpauthUrl: string }; onEnabled: (codes: string[]) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const enable = useMutation({
    mutationFn: (c: string) => apiFetch<{ recoveryCodes: string[] }>('/auth/mfa/enable', { method: 'POST', json: { code: c } }),
    onSuccess: (res) => onEnabled(res.recoveryCodes ?? []),
    onError: (e) => setError(describeError(e)),
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    const clean = code.replace(/\s/g, '');
    if (!SIX_DIGITS.test(clean)) {
      setError('Enter the 6 digit code from your authenticator app');
      return;
    }
    setError(null);
    enable.mutate(clean);
  }
  return (
    <div className="grid gap-5 md:grid-cols-[auto_1fr]">
      <QrCode value={setup.otpauthUrl} label="QR code for your authenticator app" />
      <div className="grid content-start gap-3">
        <ol className="grid list-decimal gap-1 pl-5 text-sm text-ink-soft">
          <li>Scan the code with Google Authenticator, 1Password, Authy or a similar app.</li>
          <li>Cannot scan? Enter this key in the app instead (time based, 6 digits).</li>
          <li>Type the 6 digit code the app shows to finish.</li>
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <code data-testid="mfa-secret" className="select-all rounded-control border border-rule bg-sheet px-2 py-1 font-mono text-sm tracking-wider">
            {groupSecret(setup.secret)}
          </code>
          <CopyButton value={setup.secret} label="Copy key" />
          <CopyButton value={setup.otpauthUrl} label="Copy setup link" />
        </div>
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2" noValidate>
          <Field label="Authentication code" error={error ?? undefined} className="w-44">
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              className="tracking-[0.2em]"
            />
          </Field>
          <Button type="submit" variant="primary" loading={enable.isPending} className={error ? 'mb-5' : undefined}>
            Turn on two step verification
          </Button>
        </form>
      </div>
    </div>
  );
}

export function MfaPanel() {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: MFA_KEY, queryFn: () => apiFetch<MfaStatus>('/auth/mfa') });
  const [setupData, setSetupData] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const setup = useMutation({
    mutationFn: () => apiFetch<{ secret: string; otpauthUrl: string }>('/auth/mfa/setup', { method: 'POST' }),
    onSuccess: setSetupData,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: MFA_KEY });

  let body;
  if (status.isPending) body = <Skeleton className="h-16 w-full max-w-md" />;
  else if (status.isError) body = <ErrorState error={status.error} onRetry={() => status.refetch()} />;
  else if (codes) {
    body = <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />;
  } else if (status.data.enabled) {
    body = (
      <div className="grid gap-4">
        <Facts
          items={[
            ['Status', <Badge key="s" tone="success">on</Badge>],
            ['Turned on', formatDateTime(status.data.enabledAt)],
            ['Recovery codes left', <span key="r" className="tabular-nums">{status.data.recoveryCodesRemaining}</span>],
          ]}
        />
        <MfaManage onCodes={setCodes} onDisabled={refresh} />
      </div>
    );
  } else if (setupData) {
    body = (
      <EnrolForm
        setup={setupData}
        onEnabled={(c) => {
          setSetupData(null);
          setCodes(c);
          void refresh();
        }}
      />
    );
  } else {
    body = (
      <div className="grid gap-2">
        <p className="text-sm text-ink-soft">
          Two step verification is off. With it on, signing in also needs a code from an authenticator app on your phone.
        </p>
        <div>
          <Button variant="primary" onClick={() => setup.mutate()} loading={setup.isPending}>
            Set up two step verification
          </Button>
        </div>
        <FormError message={setup.error ? describeError(setup.error) : null} />
      </div>
    );
  }
  return (
    <Section id="mfa" title="Two step verification" description="An authenticator app code is asked for after your password.">
      {body}
    </Section>
  );
}
