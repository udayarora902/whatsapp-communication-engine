import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { OPT_IN_LABELS, type OptInStatus, type Tag } from './types';

// Shown when the member lacks the permission for a whole page; the API would refuse anyway.
export function Forbidden({ what }: { what: string }) {
  return (
    <div role="alert" className="mx-auto grid max-w-md justify-items-center gap-2 px-6 py-16 text-center">
      <Lock className="size-5 text-ink-muted" aria-hidden />
      <h2 className="run-in text-lg">You do not have access to {what}</h2>
      <p className="text-sm text-ink-soft">Ask an owner or admin of this workspace for the permission you need.</p>
    </div>
  );
}

const OPT_IN_TONES = { OPTED_IN: 'success', UNKNOWN: 'neutral', OPTED_OUT: 'critical' } as const;

export function OptInBadge({ status }: { status: OptInStatus }) {
  return <Badge tone={OPT_IN_TONES[status]}>{OPT_IN_LABELS[status]}</Badge>;
}

export function TagChip({ tag, children }: { tag: Pick<Tag, 'name' | 'color'>; children?: ReactNode }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-sm border border-rule bg-sheet px-1.5 text-2xs leading-5 text-ink-soft">
      <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: tag.color ?? 'var(--color-ink-muted)' }} />
      <span className="truncate">{tag.name}</span>
      {children}
    </span>
  );
}

// A run-in section head: condensed bold label over a hairline, the page's only heading style.
export function SectionHead({ title, action, id }: { title: string; action?: ReactNode; id?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-rule-strong pb-1.5">
      <h2 id={id} className="run-in text-base uppercase tracking-wide text-ink">
        {title}
      </h2>
      {action}
    </div>
  );
}

// Converts a yyyy-mm-dd date input into the start or end of that local day as an ISO instant.
export function dayBoundary(day: string, edge: 'start' | 'end'): string | undefined {
  if (!day) return undefined;
  const date = new Date(`${day}T${edge === 'start' ? '00:00:00.000' : '23:59:59.999'}`);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
