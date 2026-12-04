'use client';

import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui/states';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/utils';

// A settings section: a run-in head over a hairline rule, never a card.
export function Section({
  title,
  description,
  actions,
  children,
  className,
  id,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  const headingId = id ? `${id}-heading` : undefined;
  return (
    <section aria-labelledby={headingId} className={cn('grid gap-3', className)}>
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-rule pb-2">
        <div className="grid gap-0.5">
          <h2 id={headingId} className="run-in text-lg">
            {title}
          </h2>
          {description ? <p className="max-w-[70ch] text-sm text-ink-soft">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function SettingsBody({ children }: { children: ReactNode }) {
  return <div className="grid max-w-5xl gap-8 px-4 py-5 sm:px-6">{children}</div>;
}

// Page level permission gate: the API refuses too, this just says why before anything loads.
export function Gate({ all = [], any, children }: { all?: string[]; any?: string[]; children: ReactNode }) {
  const { can, permissions, me } = useAuth();
  const allowed = can(...all) && (!any || any.some((p) => can(p)));
  if (allowed) return <>{children}</>;
  // Every member holds at least org:read, so an empty set means the membership is still loading.
  if (permissions.size === 0 && !me?.isPlatformAdmin) {
    return (
      <div role="status" aria-label="Loading" className="grid gap-3 px-6 py-6">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-24 w-full max-w-3xl" />
      </div>
    );
  }
  return (
    <div role="alert" className="mx-auto grid max-w-md justify-items-center gap-2 px-6 py-14 text-center">
      <Lock className="size-5 text-ink-muted" aria-hidden />
      <h2 className="run-in text-lg">You do not have access to this</h2>
      <p className="text-sm text-ink-soft">Ask an owner or admin of this workspace for the permission you need.</p>
    </div>
  );
}

export function FormError({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm font-medium text-critical">
      {message}
    </p>
  );
}

// Key and value pairs set as a classified column: label in small caps, value in body type.
export function Facts({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[max-content_1fr]">
      {items.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="label-caps self-center">{label}</dt>
          <dd className="text-sm text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
