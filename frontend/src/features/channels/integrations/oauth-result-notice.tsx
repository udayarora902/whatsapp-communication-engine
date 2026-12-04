'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { BoxedListing } from '@/components/ui/boxed-listing';

const MESSAGES: Record<string, string> = {
  OAUTH_DENIED: 'The connection was cancelled on the provider screen. Nothing was connected.',
  OAUTH_INCOMPLETE: 'The provider sent you back without completing the connection. Try connecting again.',
  OAUTH_STATE_INVALID: 'The connection link expired or was already used. Start the connection again.',
};

// Reads the result the OAuth callback appends when it sends the merchant back to the app.
function Notice() {
  const params = useSearchParams();
  const error = params.get('error');
  if (params.get('connected') === '1') {
    return <p role="status" className="border border-success/40 bg-success-tint px-3 py-2 text-sm text-success">Connected. New orders and events will start arriving within a few minutes.</p>;
  }
  if (!error) return null;
  return (
    <BoxedListing heading="Connection did not complete">
      {MESSAGES[error] ?? 'The provider did not accept the connection. Check the store or account and try again.'}
    </BoxedListing>
  );
}

export function OAuthResultNotice() {
  return (
    <Suspense>
      <Notice />
    </Suspense>
  );
}
