'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { describeError } from '@/lib/api/client';
import { safeNext, sessionAction } from '@/lib/auth/session-actions';
import { AuthCard } from '../../auth-card';

const SSO_ERRORS: Record<string, string> = {
  SSO_USER_NOT_PROVISIONED: 'Your account is not set up in this workspace yet. Ask an admin to invite you.',
  SSO_REPLAY: 'This sign in link was already used. Start again.',
  SSO_REQUIRED: 'Your company requires single sign on.',
};

function Complete() {
  const params = useSearchParams();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const code = params.get('code');
    const failure = params.get('error');
    const state = sessionStorage.getItem('wce.sso.state');
    const next = safeNext(sessionStorage.getItem('wce.sso.next'));
    sessionStorage.removeItem('wce.sso.state');
    sessionStorage.removeItem('wce.sso.next');
    const run = async () => {
      if (failure) throw new Error(SSO_ERRORS[failure] ?? 'Single sign on did not complete.');
      if (!code || !state) throw new Error('This sign in started in another browser or expired. Start again.');
      await sessionAction('sso-exchange', { code, state });
      router.replace(next);
    };
    run().catch((e: unknown) => setError(e instanceof Error && !('status' in e) ? e.message : describeError(e)));
  }, [params, router]);

  if (error) return <AuthCard title="Could not sign you in" description={error}><Link href="/login" className="text-sm text-spot hover:underline">Back to sign in</Link></AuthCard>;
  return <AuthCard title="Signing you in" description="Finishing single sign on."><span role="status" className="sr-only">Signing in</span></AuthCard>;
}

export default function SsoCompletePage() {
  return <Suspense><Complete /></Suspense>;
}
