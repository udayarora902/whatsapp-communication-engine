'use client';

import { Lock } from 'lucide-react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { ApiError, describeError } from '@/lib/api/client';

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

// Shown instead of a list when the member lacks the read permission; the API would refuse anyway.
export function NoAccess({ what }: { what: string }) {
  return (
    <div role="alert" className="mx-auto grid max-w-md justify-items-center gap-2 px-6 py-12 text-center">
      <Lock className="size-5 text-ink-muted" aria-hidden />
      <h2 className="run-in text-lg">You do not have access to {what}</h2>
      <p className="text-sm text-ink-soft">Ask an owner or admin of this workspace for the permission you need.</p>
    </div>
  );
}

// Validation failures arrive either as class-validator messages (an array) or as { errors: [] }.
export function serverErrorLines(error: unknown): string[] {
  if (!(error instanceof ApiError)) return [describeError(error)];
  const details = error.details as unknown;
  const list = Array.isArray(details)
    ? details
    : details && typeof details === 'object' && Array.isArray((details as { errors?: unknown }).errors)
      ? (details as { errors: unknown[] }).errors
      : [];
  const lines = list.filter((l): l is string => typeof l === 'string');
  return lines.length > 0 ? [error.message, ...lines] : [describeError(error)];
}

export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  const [first, ...rest] = serverErrorLines(error);
  return (
    <div role="alert" className="grid gap-1 border-l-2 border-critical pl-3 text-sm text-critical">
      <p className="font-medium">{first}</p>
      {rest.length > 0 ? (
        <ul className="list-disc pl-4 text-2xs">
          {rest.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export async function copyText(text: string, label = 'Copied'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(label);
  } catch {
    toast.error('Copy failed. Select the text and copy it manually.');
  }
}

export function toastError(error: unknown) {
  toast.error(describeError(error));
}

// A ruled label and figure list, the same reading pattern as the Today summary.
export function RuledFigures({ rows, className }: { rows: Array<[string, string]>; className?: string }) {
  return (
    <dl className={`divide-y divide-rule border-y border-rule-strong ${className ?? ''}`}>
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 py-2">
          <dt className="text-sm text-ink-soft">{label}</dt>
          <dd className="text-base font-semibold tabular-nums text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-3" aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule pb-1.5">
        <h2 className="run-in text-lg">{title}</h2>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}
