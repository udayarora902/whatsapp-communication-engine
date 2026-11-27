import { cva, type VariantProps } from 'class-variance-authority';
import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

const badge = cva('inline-flex items-center gap-1 rounded-sm px-1.5 text-2xs font-semibold leading-5 [font-stretch:85%]', {
  variants: {
    tone: {
      neutral: 'bg-paper-sunk text-ink-soft',
      spot: 'bg-spot-tint text-spot-strong',
      success: 'bg-success-tint text-success',
      warning: 'bg-warning-tint text-[oklch(0.45_0.11_65)]',
      critical: 'bg-critical-tint text-critical',
    },
  },
  defaultVariants: { tone: 'neutral' },
});

export function Badge({ className, tone, ...props }: HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badge>) {
  return <span className={cn(badge({ tone }), className)} {...props} />;
}

const STATUS_TONES: Record<string, VariantProps<typeof badge>['tone']> = {
  ACTIVE: 'success', CONNECTED: 'success', COMPLETED: 'success', APPROVED: 'success', DELIVERED: 'success', READ: 'success', READY: 'success', PUBLISHED: 'success', RESOLVED: 'neutral',
  RUNNING: 'spot', OPEN: 'spot', SCHEDULED: 'spot', QUEUED: 'spot', SENT: 'spot', PROCESSING: 'spot', QUEUING: 'spot',
  PENDING: 'warning', PAUSED: 'warning', WAITING: 'warning', DRAFT: 'neutral', SNOOZED: 'warning', PENDING_APPROVAL: 'warning', TRIALING: 'warning',
  FAILED: 'critical', ERROR: 'critical', REJECTED: 'critical', DISCONNECTED: 'critical', CANCELLED: 'neutral', EXPIRED: 'critical', PAST_DUE: 'critical',
};

export function StatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return null;
  const label = status.toLowerCase().replace(/_/g, ' ');
  return <Badge tone={STATUS_TONES[status] ?? 'neutral'}>{label}</Badge>;
}
