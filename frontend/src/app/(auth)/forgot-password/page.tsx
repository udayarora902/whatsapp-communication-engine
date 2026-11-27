'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { describeError } from '@/lib/api/client';
import { publicApi } from '@/lib/auth/session-actions';
import { AuthCard } from '../auth-card';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'pending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setState('pending');
    setError(null);
    try {
      await publicApi('/auth/forgot-password', { json: { email: email.trim() } });
      setState('sent');
    } catch (err) {
      setError(describeError(err));
      setState('idle');
    }
  }

  if (state === 'sent') {
    // The same message shows whether or not the account exists, so the page cannot be used to probe emails.
    return (
      <AuthCard title="Check your email" description={`If ${email.trim()} has an account, a reset link is on its way. It expires in one hour.`}>
        <Link href="/login" className="text-sm font-medium text-spot hover:underline">Back to sign in</Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="Reset your password" footer={<Link href="/login" className="text-spot hover:underline">Back to sign in</Link>}>
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <Field label="Work email" error={error ?? undefined}>
          <Input type="email" required autoComplete="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={state === 'pending'} disabled={!email.includes('@')}>Send reset link</Button>
      </form>
    </AuthCard>
  );
}
