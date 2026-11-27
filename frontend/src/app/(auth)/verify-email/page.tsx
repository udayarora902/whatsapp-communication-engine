'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { describeError } from '@/lib/api/client';
import { publicApi } from '@/lib/auth/session-actions';
import { AuthCard } from '../auth-card';

function Verify() {
  const token = useSearchParams().get('token');
  const [state, setState] = useState<'pending' | 'done' | 'failed'>('pending');
  const [error, setError] = useState('');
  const started = useRef(false);

  useEffect(() => {
    // Tokens are single use; the ref keeps React strict mode from spending it twice.
    if (started.current || !token) return;
    started.current = true;
    publicApi('/auth/verify-email', { json: { token } })
      .then(() => setState('done'))
      .catch((e) => {
        setError(describeError(e));
        setState('failed');
      });
  }, [token]);

  if (!token || state === 'failed') {
    return <AuthCard title="This link did not work" description={error || 'The verification link is incomplete or has expired.'}><Link href="/login" className="text-sm text-spot hover:underline">Sign in to request a new link</Link></AuthCard>;
  }
  if (state === 'pending') return <AuthCard title="Verifying your email" description="One moment." ><span role="status" className="sr-only">Verifying</span></AuthCard>;
  return <AuthCard title="Email verified" description="Your email address is confirmed."><Link href="/" className="text-sm font-medium text-spot hover:underline">Continue to WhatsApp Communication Engine</Link></AuthCard>;
}

export default function VerifyEmailPage() {
  return <Suspense><Verify /></Suspense>;
}
