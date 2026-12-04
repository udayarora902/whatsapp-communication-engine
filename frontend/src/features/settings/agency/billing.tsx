'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StatusBadge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { apiFetch } from '@/lib/api/client';
import { formatMoneyMinor, formatNumber } from '@/lib/utils';
import type { MeterSummary } from '../billing/types';
import { Section } from '../shared/section';

interface InvoiceTotals {
  currency: string;
  openCount: number;
  openMinor: number;
  paidCount: number;
  paidMinor: number;
}

interface ClientBilling {
  id: string;
  name: string;
  isActive: boolean;
  subscription: { status: string; planKey: string; planName: string; currentPeriodEnd: string; cancelAtPeriodEnd: boolean } | null;
  usage?: Record<string, MeterSummary>;
  invoices?: InvoiceTotals[];
}

interface AgencyBilling {
  items: ClientBilling[];
  total: number;
  period?: string;
  totals?: { clients: number; usage?: Record<string, number>; invoices?: InvoiceTotals[] };
}

const PAGE_SIZE = 25;
const currentPeriod = () => new Date().toISOString().slice(0, 7);

function money(list: InvoiceTotals[] | undefined, field: 'openMinor' | 'paidMinor'): string {
  if (!list?.length) return formatMoneyMinor(0);
  return list.map((t) => formatMoneyMinor(t[field], t.currency)).join(' + ');
}

// Read only roll up: plan changes and payments stay with each client's own billing page.
export function AgencyBillingTable() {
  const [page, setPage] = useState(1);
  const [period, setPeriod] = useState(currentPeriod);
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(period);
  const data = useQuery({
    queryKey: ['settings', 'agency', 'billing', page, period],
    queryFn: () => apiFetch<AgencyBilling>(`/agency/billing?page=${page}&pageSize=${PAGE_SIZE}&period=${period}`),
    enabled: valid,
    placeholderData: keepPreviousData,
  });
  const sent = (c: ClientBilling) => c.usage?.MESSAGES_SENT;
  return (
    <Section
      id="agency-billing"
      title="Consolidated billing"
      description="Every client's plan, message volume and invoices in one place, for the month you pick."
      actions={
        <label className="flex items-center gap-2 text-sm">
          <span className="label-caps">Month</span>
          <Input type="month" className="w-40" value={period} max={currentPeriod()} onChange={(e) => { setPeriod(e.target.value); setPage(1); }} />
        </label>
      }
    >
      {data.isPending ? (
        <SkeletonRows rows={3} />
      ) : data.isError ? (
        <ErrorState error={data.error} onRetry={() => data.refetch()} />
      ) : data.data.items.length === 0 ? (
        <EmptyState title="No clients to bill" body="Consolidated billing fills in once you create client workspaces." />
      ) : (
        <>
          <Table aria-label="Consolidated billing">
            <THead>
              <tr>
                <Th>Client</Th>
                <Th>Plan</Th>
                <Th className="text-right">Messages sent</Th>
                <Th className="hidden text-right md:table-cell">Open invoices</Th>
                <Th className="hidden text-right md:table-cell">Paid</Th>
              </tr>
            </THead>
            <TBody>
              {data.data.items.map((c) => (
                <Tr key={c.id}>
                  <Td className="run-in">{c.name}</Td>
                  <Td>{c.subscription ? <>{c.subscription.planName} <StatusBadge status={c.subscription.status} /></> : <span className="text-ink-muted">No plan</span>}</Td>
                  <Td className="text-right tabular-nums">
                    {formatNumber(sent(c)?.total ?? 0)}
                    {sent(c)?.limit ? <span className="text-ink-muted"> / {formatNumber(sent(c)?.limit)}</span> : null}
                  </Td>
                  <Td className="hidden text-right tabular-nums md:table-cell">{money(c.invoices, 'openMinor')}</Td>
                  <Td className="hidden text-right tabular-nums md:table-cell">{money(c.invoices, 'paidMinor')}</Td>
                </Tr>
              ))}
              {data.data.totals ? (
                <tr className="border-t-2 border-rule-strong font-semibold">
                  <Td>All {formatNumber(data.data.totals.clients)} clients</Td>
                  <Td />
                  <Td className="text-right tabular-nums">{formatNumber(data.data.totals.usage?.MESSAGES_SENT ?? 0)}</Td>
                  <Td className="hidden text-right tabular-nums md:table-cell">{money(data.data.totals.invoices, 'openMinor')}</Td>
                  <Td className="hidden text-right tabular-nums md:table-cell">{money(data.data.totals.invoices, 'paidMinor')}</Td>
                </tr>
              ) : null}
            </TBody>
          </Table>
          {data.data.total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={data.data.total} onPage={setPage} /> : null}
        </>
      )}
    </Section>
  );
}
