'use client';

import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/ui/badge';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { cn, formatDateTime, formatRelative } from '@/lib/utils';
import { useExecution, useExecutionActions } from '../api';
import { NO_ACCESS } from '../list/automations-page';
import { humanize, type ExecutionStep } from '../types';

function Json({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined || (typeof value === 'object' && Object.keys(value as object).length === 0)) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-ink-soft">{label}</summary>
      <pre className="mt-1 max-h-64 overflow-auto bg-paper-sunk p-2 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
}

function Step({ step }: { step: ExecutionStep }) {
  const failed = step.status === 'FAILED';
  return (
    <li className={cn('relative grid gap-1 border-l-2 py-2 pl-4', failed ? 'border-critical' : step.status === 'WAITING' ? 'border-warning' : 'border-ink-soft')}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm">
          <span className="tabular-nums text-ink-muted">{step.sequence}.</span> <span className="run-in">{humanize(step.nodeType)}</span>{' '}
          <span className="text-ink-muted">({step.nodeId})</span>
        </p>
        <div className="flex items-center gap-2 text-2xs text-ink-muted">
          {step.attempt > 1 ? <span>attempt {step.attempt}</span> : null}
          <span className="tabular-nums" title={formatDateTime(step.startedAt)}>{formatDateTime(step.startedAt)}</span>
          <StatusBadge status={step.status} />
        </div>
      </div>
      {step.error ? <p className="text-sm text-critical">{step.error}</p> : null}
      <Json label="Input" value={step.input} />
      <Json label="Output" value={step.output} />
    </li>
  );
}

export function ExecutionDetailView({ id }: { id: string }) {
  const { can } = useAuth();
  const run = useExecution(id);
  const actions = useExecutionActions(id);
  const [confirmCancel, setConfirmCancel] = useState(false);
  if (!can('automations:read')) return <ErrorState error={NO_ACCESS} />;
  if (run.isPending) {
    return (
      <div className="grid gap-3 p-6" role="status" aria-label="Loading run">
        <Skeleton className="h-7 w-72" />
        <Skeleton className="h-4 w-96" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (run.isError) return <ErrorState error={run.error} onRetry={() => void run.refetch()} />;
  const r = run.data;
  const active = r.status === 'RUNNING' || r.status === 'WAITING';
  const wait = r.context.waitingFor;
  const canWrite = can('automations:write');

  const retry = async () => {
    try {
      await actions.retry.mutateAsync();
      toast.success('Retrying from the failed step');
    } catch (error) {
      toast.error(describeError(error));
    }
  };
  const cancel = async () => {
    try {
      await actions.cancel.mutateAsync();
      toast.success('Run cancelled');
    } catch (error) {
      toast.error(describeError(error));
    }
    setConfirmCancel(false);
  };

  return (
    <div className="mx-auto grid max-w-4xl gap-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-rule pb-4">
        <div className="grid gap-1">
          <Link href={`/automations/executions?workflowId=${r.workflowId}`} className="text-sm text-spot underline-offset-4 hover:underline">
            Runs of {r.workflow.name}
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            Run <StatusBadge status={r.status} />
          </h1>
          <p className="text-sm text-ink-soft">
            Started {formatDateTime(r.startedAt)} on version {r.version.version}
            {r.finishedAt ? `, finished ${formatRelative(r.finishedAt)}` : ''}. {r.stepCount} {r.stepCount === 1 ? 'step' : 'steps'}.
            {r.contactId ? (
              <>
                {' '}
                <Link className="underline" href={`/contacts/${r.contactId}`}>
                  Open contact
                </Link>
              </>
            ) : null}
          </p>
        </div>
        {canWrite ? (
          <div className="flex gap-2">
            {r.status === 'FAILED' ? (
              <Button variant="primary" onClick={retry} loading={actions.retry.isPending}>
                Retry from failed step
              </Button>
            ) : null}
            {active ? (
              <Button variant="danger" onClick={() => setConfirmCancel(true)}>
                Cancel run
              </Button>
            ) : null}
            <Link className="self-center text-sm text-spot underline-offset-4 hover:underline" href={`/automations/${r.workflowId}`}>
              Open automation
            </Link>
          </div>
        ) : null}
      </header>

      {r.status === 'FAILED' && r.error ? (
        <BoxedListing heading="Run failed">{r.error}</BoxedListing>
      ) : null}
      {r.status === 'WAITING' ? (
        <section aria-label="Current wait" className="grid gap-1 border-l-4 border-warning bg-warning-tint/50 px-3 py-2 text-sm">
          <p className="run-in">Waiting</p>
          {wait ? (
            <p>
              For {humanize(wait.event)}
              {wait.replyIds?.length ? ` with reply ${wait.replyIds.join(' or ')}` : ''} until {formatDateTime(wait.timeoutAt)}, then continues at {wait.nodeId}.
            </p>
          ) : (
            <p>
              Resumes {r.resumeAt ? `${formatRelative(r.resumeAt)} (${formatDateTime(r.resumeAt)})` : 'when its condition is met'} at {r.currentNodeId}.
            </p>
          )}
        </section>
      ) : null}

      <section aria-labelledby="timeline" className="grid gap-2">
        <h2 id="timeline" className="run-in text-lg">
          Steps
        </h2>
        {r.steps.length === 0 ? (
          <p className="text-sm text-ink-soft">No steps have run yet.</p>
        ) : (
          <ol className="grid gap-0">
            {r.steps.map((s) => (
              <Step key={s.id} step={s} />
            ))}
          </ol>
        )}
        <Json label="Trigger event" value={r.triggerEvent} />
      </section>
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel this run?"
        body="It stops now and the remaining steps never run. This cannot be undone."
        confirmLabel="Cancel run"
        pending={actions.cancel.isPending}
        onConfirm={cancel}
      />
    </div>
  );
}
