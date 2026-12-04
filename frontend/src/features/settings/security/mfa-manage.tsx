'use client';

import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { apiFetch, describeError } from '@/lib/api/client';
import { FormError } from '../shared/section';

export const SIX_DIGITS = /^\d{6}$/;

function RegenerateDialog({ open, onOpenChange, onCodes }: { open: boolean; onOpenChange: (o: boolean) => void; onCodes: (c: string[]) => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const regen = useMutation({
    mutationFn: (c: string) => apiFetch<{ recoveryCodes: string[] }>('/auth/mfa/recovery-codes/regenerate', { method: 'POST', json: { code: c } }),
    onSuccess: (res) => {
      onOpenChange(false);
      setCode('');
      onCodes(res.recoveryCodes ?? []);
    },
    onError: (e) => setError(describeError(e)),
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    const clean = code.replace(/\s/g, '');
    if (!SIX_DIGITS.test(clean)) return setError('Enter the 6 digit code from your authenticator app');
    setError(null);
    regen.mutate(clean);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New recovery codes" description="Your current recovery codes stop working as soon as new ones are made.">
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <Field label="Authentication code" error={error ?? undefined}>
          <Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus />
        </Field>
        <div className="flex justify-end gap-2">
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" variant="primary" loading={regen.isPending}>Make new codes</Button>
        </div>
      </form>
    </Dialog>
  );
}

function DisableDialog({ open, onOpenChange, onDisabled }: { open: boolean; onOpenChange: (o: boolean) => void; onDisabled: () => void }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const disable = useMutation({
    mutationFn: (body: Record<string, string>) => apiFetch('/auth/mfa/disable', { method: 'POST', json: body }),
    onSuccess: () => {
      onOpenChange(false);
      toast.success('Two step verification is off');
      onDisabled();
    },
    onError: (e) => setError(describeError(e)),
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    const clean = code.replace(/\s/g, '');
    if (!password) return setError('Enter your password');
    if (!useRecovery && !SIX_DIGITS.test(clean)) return setError('Enter the 6 digit code from your authenticator app');
    if (useRecovery && !code.trim()) return setError('Enter a recovery code');
    setError(null);
    disable.mutate(useRecovery ? { password, recoveryCode: code.trim() } : { password, code: clean });
  }
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Turn off two step verification"
      description="Your account will be protected by your password alone. Workspaces that require two step verification will stop letting you in."
    >
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label={useRecovery ? 'Recovery code' : 'Authentication code'}>
          <Input value={code} onChange={(e) => setCode(e.target.value)} inputMode={useRecovery ? 'text' : 'numeric'} autoComplete="one-time-code" maxLength={useRecovery ? 32 : 7} />
        </Field>
        <button type="button" className="justify-self-start text-sm text-spot hover:underline" onClick={() => { setUseRecovery(!useRecovery); setCode(''); }}>
          {useRecovery ? 'Use an authenticator code' : 'Use a recovery code instead'}
        </button>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button onClick={() => onOpenChange(false)}>Keep it on</Button>
          <Button type="submit" variant="danger" loading={disable.isPending}>Turn off</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function MfaManage({ onCodes, onDisabled }: { onCodes: (c: string[]) => void; onDisabled: () => void }) {
  const [regenOpen, setRegenOpen] = useState(false);
  const [disableOpen, setDisableOpen] = useState(false);
  return (
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => setRegenOpen(true)}>Make new recovery codes</Button>
      <Button variant="danger" onClick={() => setDisableOpen(true)}>Turn off</Button>
      <RegenerateDialog open={regenOpen} onOpenChange={setRegenOpen} onCodes={onCodes} />
      <DisableDialog open={disableOpen} onOpenChange={setDisableOpen} onDisabled={onDisabled} />
    </div>
  );
}
