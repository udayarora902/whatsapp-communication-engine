'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect } from 'react';
import { StatusBadge } from '@/components/ui/badge';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { buttonVariants } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { apiFetch } from '@/lib/api/client';
import { formatDateTime, formatNumber } from '@/lib/utils';
import { contactKeys } from '../api';
import type { ContactImport, Paginated } from '../types';

const FINISHED = ['COMPLETED', 'FAILED'];

// Polls one import until the worker finishes it, then shows what landed and which rows did not.
export function ImportProgress({ importId, onRestart }: { importId: string; onRestart: () => void }) {
  const queryClient = useQueryClient();
  const job = useQuery({
    queryKey: [...contactKeys.imports, importId],
    queryFn: () => apiFetch<ContactImport>(`/contacts/imports/${importId}`),
    refetchInterval: (q) => (q.state.data && FINISHED.includes(q.state.data.status) ? false : 1500),
  });
  const finished = !!job.data && FINISHED.includes(job.data.status);
  useEffect(() => {
    if (finished) {
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
      void queryClient.invalidateQueries({ queryKey: contactKeys.tags });
    }
  }, [finished, queryClient]);

  if (job.isError && !job.data) return <ErrorState error={job.error} onRetry={() => job.refetch()} />;
  const d = job.data;
  const done = (d?.importedRows ?? 0) + (d?.failedRows ?? 0);
  const percent = d && d.totalRows > 0 ? Math.min(100, Math.round((done / d.totalRows) * 100)) : finished ? 100 : 0;

  return (
    <section aria-labelledby="progress-head" className="grid gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="progress-head" className="run-in text-lg">
          {d?.status === 'COMPLETED' ? 'Import finished' : d?.status === 'FAILED' ? 'Import failed' : 'Importing contacts'}
        </h2>
        {d ? <StatusBadge status={d.status} /> : null}
      </div>
      <div
        role="progressbar"
        aria-label="Import progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-2 w-full overflow-hidden rounded-full bg-paper-sunk"
      >
        <div className="h-full bg-spot transition-[width] duration-300 ease-out-quint" style={{ width: `${percent}%` }} />
      </div>
      <dl className="grid grid-cols-3 divide-x divide-rule border-y border-rule-strong text-sm">
        {[
          ['Rows read', d?.totalRows],
          ['Imported', d?.importedRows],
          ['Not imported', d?.failedRows],
        ].map(([label, value]) => (
          <div key={label as string} className="grid gap-0.5 px-3 py-2">
            <dt className="label-caps">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{formatNumber(value as number | undefined)}</dd>
          </div>
        ))}
      </dl>
      {d && d.failedRows > 0 && finished ? (
        <BoxedListing tone="warning" heading={`${formatNumber(d.failedRows)} rows were not imported`}>
          The problems are listed by row number below. Fix those rows and import them again.
        </BoxedListing>
      ) : null}
      {d && d.errors.length > 0 ? (
        <Table aria-label="Row errors">
          <THead>
            <tr>
              <Th className="w-20 text-right">Row</Th>
              <Th>Problem</Th>
            </tr>
          </THead>
          <TBody>
            {d.errors.slice(0, 200).map((e, i) => (
              <Tr key={`${e.row}-${i}`}>
                <Td className="text-right tabular-nums">{e.row}</Td>
                <Td className="break-words text-ink-soft">{e.message}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      ) : null}
      {finished ? (
        <div className="flex flex-wrap gap-2">
          <Link href="/contacts" className={buttonVariants({ variant: 'primary' })}>
            View contacts
          </Link>
          <button type="button" className={buttonVariants({ variant: 'secondary' })} onClick={onRestart}>
            Import another file
          </button>
        </div>
      ) : (
        <p className="text-sm text-ink-soft">You can leave this page; the import keeps running.</p>
      )}
    </section>
  );
}

export function RecentImports() {
  const imports = useQuery({
    queryKey: [...contactKeys.imports, 'recent'],
    queryFn: () => apiFetch<Paginated<ContactImport>>('/contacts/imports?pageSize=10'),
  });
  if (!imports.data || imports.data.items.length === 0) return null;
  return (
    <section aria-labelledby="recent-head" className="grid gap-2">
      <h2 id="recent-head" className="run-in text-base uppercase tracking-wide">
        Recent imports
      </h2>
      <Table>
        <THead>
          <tr>
            <Th>Started</Th>
            <Th>Status</Th>
            <Th className="text-right">Imported</Th>
            <Th className="text-right">Not imported</Th>
          </tr>
        </THead>
        <TBody>
          {imports.data.items.map((i) => (
            <Tr key={i.id}>
              <Td className="tabular-nums">{formatDateTime(i.createdAt)}</Td>
              <Td>
                <StatusBadge status={i.status} />
              </Td>
              <Td className="text-right tabular-nums">{formatNumber(i.importedRows)}</Td>
              <Td className={i.failedRows > 0 ? 'text-right font-semibold tabular-nums text-critical' : 'text-right tabular-nums'}>{formatNumber(i.failedRows)}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </section>
  );
}
