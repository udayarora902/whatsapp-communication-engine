'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { describeError } from '@/lib/api/client';
import { publicApi } from '@/lib/auth/session-actions';
import { AuthCard } from '../auth-card';

function ResetForm() {
  const token = useSearchParams().get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [state, setState] = useState<'idle' | 'pending' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < 10) return setError('Use at least 10 characters');
    if (password !== confirm) return setError('The two passwords do not match');
    setState('pending');
    setError(null);
    try {
      await publicApi('/auth/reset-password', { json: { token, password } });
      setState('done');
    } catch (err) {
      setError(describeError(err));
      setState('idle');
    }
  }

  if (!token) return <AuthCard title="This link is incomplete" description="Open the reset link from your email again, or request a new one."><Link href="/forgot-password" className="text-sm text-spot hover:underline">Request a new link</Link></AuthCard>;
  if (state === 'done') return <AuthCard title="Password updated" description="You were signed out everywhere. Sign in with your new password."><Link href="/login" className="text-sm font-medium text-spot hover:underline">Sign in</Link></AuthCard>;

  return (
    <AuthCard title="Choose a new password">
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <Field label="New password" hint="At least 10 characters.">
          <Input type="password" autoComplete="new-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label="Confirm password" error={error ?? undefined}>
          <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={state === 'pending'}>Update password</Button>
      </form>
    </AuthCard>
  );
}

export default function ResetPasswordPage() {
  return <Suspense><ResetForm /></Suspense>;
}
