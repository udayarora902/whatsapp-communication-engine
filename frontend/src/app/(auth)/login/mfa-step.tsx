'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { describeError } from '@/lib/api/client';
import { sessionAction } from '@/lib/auth/session-actions';
import { AuthCard } from '../auth-card';

export function MfaStep({ mfaToken, onDone, onCancel }: { mfaToken: string; onDone: () => void; onCancel: () => void }) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = value.replace(/\s/g, '');
    if (!useRecovery && !/^\d{6}$/.test(trimmed)) {
      setError('Enter the 6 digit code from your authenticator app');
      return;
    }
    setPending(true);
    setError(null);
    try {
      await sessionAction('login-mfa', useRecovery ? { mfaToken, recoveryCode: value.trim() } : { mfaToken, code: trimmed });
      onDone();
    } catch (err) {
      setError(describeError(err));
      setPending(false);
    }
  }

  return (
    <AuthCard title="Two step verification" description={useRecovery ? 'Enter one of your recovery codes.' : 'Enter the code from your authenticator app.'}>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <Field label={useRecovery ? 'Recovery code' : 'Authentication code'} error={error ?? undefined}>
          <Input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            inputMode={useRecovery ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            autoFocus
            maxLength={useRecovery ? 32 : 7}
            className="tracking-[0.2em]"
          />
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={pending}>Verify</Button>
        <div className="flex justify-between text-sm">
          <button type="button" className="text-spot hover:underline" onClick={() => { setUseRecovery(!useRecovery); setValue(''); setError(null); }}>
            {useRecovery ? 'Use authenticator code' : 'Use a recovery code'}
          </button>
          <button type="button" className="text-ink-soft hover:underline" onClick={onCancel}>Back to sign in</button>
        </div>
      </form>
    </AuthCard>
  );
}
