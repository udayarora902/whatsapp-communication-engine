import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

// The product's signature: like a boxed classified, a ruled box is reserved for the one thing on
// a screen that needs a person now. Nothing else in the interface uses a box.
export function BoxedListing({
  heading,
  tone = 'critical',
  children,
  action,
  className,
}: {
  heading: string;
  tone?: 'critical' | 'warning';
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section
      role="status"
      className={cn(
        'grid gap-1 border-2 px-3.5 py-2.5',
        tone === 'critical' ? 'border-critical bg-critical-tint/60' : 'border-warning bg-warning-tint/70',
        className,
      )}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 className={cn('run-in text-sm uppercase tracking-wide', tone === 'critical' ? 'text-critical' : 'text-[oklch(0.45_0.11_65)]')}>
          {heading}
        </h3>
        {action}
      </div>
      <div className="text-sm text-ink">{children}</div>
    </section>
  );
}
