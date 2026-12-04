'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { API_URL, ApiError, apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { getAccessToken, getStoredOrganizationId } from '@/lib/auth/token-store';
import { formatMoneyMinor } from '@/lib/utils';
import type { Paginated } from '../team/api';
import { FormError, Section } from '../shared/section';
import { BILLING_KEYS } from './types';

interface Invoice {
  id: string;
  number: string;
  status: string;
  currency: string;
  totalMinor: number;
  periodStart: string;
  periodEnd: string;
  dueAt: string | null;
  createdAt: string;
}

const PAGE_SIZE = 10;
const day = (iso: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' }).format(new Date(iso));

// The invoice HTML needs the bearer token, so it is fetched here and shown from a blob URL. The
// tab is opened first, synchronously, so popup blockers treat it as a direct result of the click.
async function openInvoice(id: string) {
  const tab = window.open('', '_blank');
  try {
    const token = await getAccessToken();
    const org = getStoredOrganizationId();
    const res = await fetch(`${API_URL}/api/v1/billing/invoices/${id}/html`, {
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(org ? { 'x-organization-id': org } : {}) },
    });
    if (!res.ok) throw new ApiError(res.status, 'ERROR', res.status === 403 ? 'You do not have access to invoices' : 'The invoice could not be loaded');
    const url = URL.createObjectURL(new Blob([await res.text()], { type: 'text/html' }));
    if (tab) tab.location.href = url;
    else window.location.assign(url);
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    toast.error(describeError(e));
  }
}

export function Invoices() {
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: BILLING_KEYS.invoices(page),
    queryFn: () => apiFetch<Paginated<Invoice>>(`/billing/invoices?page=${page}&pageSize=${PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });
  return (
    <Section id="invoices" title="Invoices" description="GST invoices for every charge. Open one to print or save it as PDF.">
      {list.isPending ? (
        <SkeletonRows rows={3} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="No invoices yet" body="Your first invoice appears here when the trial ends or you move to a paid plan." />
      ) : (
        <>
          <Table aria-label="Invoices">
            <THead>
              <tr>
                <Th>Number</Th>
                <Th className="hidden sm:table-cell">Period</Th>
                <Th>Status</Th>
                <Th className="text-right">Total</Th>
                <Th className="w-20"><span className="sr-only">Open</span></Th>
              </tr>
            </THead>
            <TBody>
              {list.data.items.map((inv) => (
                <Tr key={inv.id}>
                  <Td className="font-mono text-sm">{inv.number}</Td>
                  <Td className="hidden text-ink-soft sm:table-cell">{day(inv.periodStart)} to {day(inv.periodEnd)}</Td>
                  <Td><StatusBadge status={inv.status} /></Td>
                  <Td className="text-right tabular-nums">{formatMoneyMinor(inv.totalMinor, inv.currency)}</Td>
                  <Td className="text-right"><Button size="sm" variant="ghost" onClick={() => void openInvoice(inv.id)}>Open</Button></Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          {list.data.total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={setPage} /> : null}
        </>
      )}
    </Section>
  );
}

const STATES: Array<[string, string]> = [
  ['AN', 'Andaman and Nicobar'], ['AP', 'Andhra Pradesh'], ['AR', 'Arunachal Pradesh'], ['AS', 'Assam'], ['BR', 'Bihar'],
  ['CH', 'Chandigarh'], ['CG', 'Chhattisgarh'], ['DN', 'Dadra, Nagar Haveli, Daman and Diu'], ['DL', 'Delhi'], ['GA', 'Goa'],
  ['GJ', 'Gujarat'], ['HR', 'Haryana'], ['HP', 'Himachal Pradesh'], ['JK', 'Jammu and Kashmir'], ['JH', 'Jharkhand'],
  ['KA', 'Karnataka'], ['KL', 'Kerala'], ['LA', 'Ladakh'], ['LD', 'Lakshadweep'], ['MP', 'Madhya Pradesh'], ['MH', 'Maharashtra'],
  ['MN', 'Manipur'], ['ML', 'Meghalaya'], ['MZ', 'Mizoram'], ['NL', 'Nagaland'], ['OR', 'Odisha'], ['PY', 'Puducherry'],
  ['PB', 'Punjab'], ['RJ', 'Rajasthan'], ['SK', 'Sikkim'], ['TN', 'Tamil Nadu'], ['TS', 'Telangana'], ['TR', 'Tripura'],
  ['UP', 'Uttar Pradesh'], ['UK', 'Uttarakhand'], ['WB', 'West Bengal'],
];

const taxSchema = z.object({
  state: z.string().regex(/^[A-Z]{2}$/, 'Choose the state of your registered business'),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine((v) => !v || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(v), 'A GSTIN has 15 characters, like 29ABCDE1234F1Z5'),
});

export function TaxDetails() {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const tax = useQuery({ queryKey: BILLING_KEYS.tax, queryFn: () => apiFetch<{ gstin: string | null; state: string | null }>('/billing/tax-details') });
  const form = useForm({ resolver: zodResolver(taxSchema), values: { state: tax.data?.state ?? '', gstin: tax.data?.gstin ?? '' } });
  const save = useMutation({
    mutationFn: (v: z.infer<typeof taxSchema>) => apiFetch('/billing/tax-details', { method: 'PUT', json: { state: v.state, gstin: v.gstin || null } }),
    onSuccess: () => {
      toast.success('Tax details saved. They apply to invoices from now on.');
      void queryClient.invalidateQueries({ queryKey: BILLING_KEYS.tax });
    },
  });
  const manage = can('billing:manage');
  return (
    <Section id="tax" title="Tax details" description="Used for GST on invoices created after you save. Without a GSTIN invoices are issued as business to consumer.">
      {tax.isError ? (
        <ErrorState error={tax.error} onRetry={() => tax.refetch()} />
      ) : (
        <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid max-w-xl gap-3 sm:grid-cols-2" noValidate>
          <Field label="State" error={form.formState.errors.state?.message}>
            <Select disabled={!manage || tax.isPending} {...form.register('state')}>
              <option value="">Choose a state</option>
              {STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </Select>
          </Field>
          <Field label="GSTIN (optional)" error={form.formState.errors.gstin?.message}>
            <Input className="font-mono uppercase" maxLength={15} disabled={!manage || tax.isPending} {...form.register('gstin')} />
          </Field>
          {manage ? (
            <div className="sm:col-span-2">
              <FormError message={save.error ? describeError(save.error) : null} />
              <Button type="submit" variant="primary" loading={save.isPending} disabled={!form.formState.isDirty}>Save tax details</Button>
            </div>
          ) : null}
        </form>
      )}
    </Section>
  );
}
