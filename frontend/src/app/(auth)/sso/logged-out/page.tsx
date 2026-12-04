'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { AuthCard } from '../../auth-card';

// Landing page after single logout through the company identity provider.
function LoggedOut() {
  const failed = useSearchParams().get('error');
  return (
    <AuthCard
      title={failed ? 'Signed out of WhatsApp Communication Engine' : 'You are signed out'}
      description={
        failed
          ? 'Your WhatsApp Communication Engine session ended, but your company sign in could not confirm the logout. Close the browser if this is a shared computer.'
          : 'Your WhatsApp Communication Engine session and your company sign in have ended.'
      }
    >
      <Link href="/login" className="text-sm font-medium text-spot hover:underline">Sign in again</Link>
    </AuthCard>
  );
}

export default function SsoLoggedOutPage() {
  return <Suspense><LoggedOut /></Suspense>;
}
