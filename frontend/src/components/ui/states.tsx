import { AlertTriangle, Lock, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError, describeError } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { Button } from './button';

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-control bg-paper-sunk', className)} />;
}

export function SkeletonRows({ rows = 6 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="divide-y divide-rule">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

// Empty states teach the next action instead of announcing that nothing is here.
export function EmptyState({ title, body, action }: { title: string; body: ReactNode; action?: ReactNode }) {
  return (
    <div className="mx-auto grid max-w-md justify-items-center gap-2 px-6 py-14 text-center">
      <h3 className="run-in text-lg text-ink">{title}</h3>
      <p className="text-sm text-ink-soft">{body}</p>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const forbidden = error instanceof ApiError && error.status === 403;
  const offline = !(error instanceof ApiError) || error.code === 'NETWORK';
  const Icon = forbidden ? Lock : offline ? WifiOff : AlertTriangle;
  return (
    <div role="alert" className="mx-auto grid max-w-md justify-items-center gap-2 px-6 py-12 text-center">
      <Icon className="size-5 text-ink-muted" aria-hidden />
      <h3 className="run-in text-lg">{forbidden ? 'You do not have access to this' : 'This did not load'}</h3>
      <p className="text-sm text-ink-soft">
        {forbidden ? 'Ask an owner or admin of this workspace for the permission you need.' : describeError(error)}
      </p>
      {onRetry && !forbidden ? (
        <Button size="sm" onClick={onRetry} className="mt-2">
          Try again
        </Button>
      ) : null}
    </div>
  );
}
