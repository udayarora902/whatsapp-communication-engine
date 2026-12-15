'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { describeError } from '@/lib/api/client';
import { publicApi, safeNext, sessionAction } from '@/lib/auth/session-actions';
import { AuthCard } from '../auth-card';
import { MfaStep } from './mfa-step';

const schema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
});
type Values = z.infer<typeof schema>;

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(params.get('expired') ? 'Your session ended. Sign in again to continue.' : null);
  const [ssoPending, setSsoPending] = useState(false);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const result = await sessionAction('login', values);
      if (result.mfaRequired && result.mfaToken) setMfaToken(result.mfaToken);
      else router.replace(next);
    } catch (e) {
      setError(describeError(e));
    }
  });

  async function startSso() {
    const email = form.getValues('email').trim();
    if (!z.string().email().safeParse(email).success) {
      form.setError('email', { message: 'Enter your work email to find your company sign in' });
      return;
    }
    setSsoPending(true);
    setError(null);
    try {
      const found = await publicApi<{ ssoAvailable: boolean }>(`/auth/sso/discover?email=${encodeURIComponent(email)}`);
      if (!found.ssoAvailable) {
        setError('Single sign on is not set up for this email domain. Sign in with your password.');
        return;
      }
      const start = await publicApi<{ redirectUrl: string; state: string }>(`/auth/sso/start?email=${encodeURIComponent(email)}`);
      sessionStorage.setItem('wce.sso.state', start.state);
      sessionStorage.setItem('wce.sso.next', next);
      window.location.assign(start.redirectUrl);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setSsoPending(false);
    }
  }

  if (mfaToken) return <MfaStep mfaToken={mfaToken} onDone={() => router.replace(next)} onCancel={() => setMfaToken(null)} />;

  return (
    <AuthCard
      title="Sign in"
      footer={
        <>
          New to WhatsApp Communication Engine? <Link href="/register" className="font-medium text-spot hover:underline">Create an account</Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        {error ? <p role="alert" className="border border-critical/40 bg-critical-tint px-3 py-2 text-sm text-critical">{error}</p> : null}
        <Field label="Work email" error={form.formState.errors.email?.message}>
          <Input type="email" autoComplete="username" autoFocus {...form.register('email')} />
        </Field>
        <Field label="Password" error={form.formState.errors.password?.message}>
          <Input type="password" autoComplete="current-password" {...form.register('password')} />
        </Field>
        <div className="flex justify-end">
          <Link href="/forgot-password" className="text-sm text-spot hover:underline">Forgot password?</Link>
        </div>
        <Button type="submit" variant="primary" size="lg" loading={form.formState.isSubmitting}>
          Sign in
        </Button>
        <Button size="lg" onClick={startSso} loading={ssoPending}>
          Sign in with company SSO
        </Button>
      </form>
    </AuthCard>
  );
}
