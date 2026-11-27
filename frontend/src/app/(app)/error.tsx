'use client';

import { ErrorState } from '@/components/ui/states';

// Route level boundary: a crash in one page keeps the shell and navigation usable.
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorState error={error} onRetry={reset} />;
}
