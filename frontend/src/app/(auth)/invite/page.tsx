'use client';

import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { apiFetch, describeError } from '@/lib/api/client';
import { refreshAccessToken, storeOrganizationId } from '@/lib/auth/token-store';
import { AuthCard } from '../auth-card';

function Accept() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const queryClient = useQueryClient();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    refreshAccessToken().then((t) => setSignedIn(!!t));
  }, []);

  async function accept() {
    setPending(true);
    setError(null);
    try {
      const member = await apiFetch<{ organizationId: string }>('/organizations/invitations/accept', { method: 'POST', json: { token } });
      // The cached workspace list predates the new membership; refresh it before switching so the
      // joined workspace is selected instead of falling back to the first one.
      storeOrganizationId(member.organizationId);
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      router.replace('/');
    } catch (e) {
      setError(describeError(e));
      setPending(false);
    }
  }

  const here = `/invite?token=${encodeURIComponent(token)}`;
  if (!token) return <AuthCard title="This invitation link is incomplete" description="Open the link from your invitation email again." />;
  if (signedIn === false) {
    return (
      <AuthCard title="Join your team" description="Sign in or create an account with the email address the invitation was sent to.">
        <div className="grid gap-2">
          <Link href={`/login?next=${encodeURIComponent(here)}`} className="inline-flex h-10 items-center justify-center rounded-control bg-spot text-sm font-medium text-spot-ink hover:bg-spot-strong">Sign in</Link>
          <Link href={`/register?next=${encodeURIComponent(here)}`} className="inline-flex h-10 items-center justify-center rounded-control border border-rule-strong text-sm font-medium hover:bg-paper">Create an account</Link>
        </div>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="Join your team" description="Accept the invitation to open the workspace.">
      {error ? <p role="alert" className="text-sm text-critical">{error}</p> : null}
      <Button variant="primary" size="lg" onClick={accept} loading={pending} disabled={signedIn === null}>Accept invitation</Button>
    </AuthCard>
  );
}

export default function InvitePage() {
  return <Suspense><Accept /></Suspense>;
}
