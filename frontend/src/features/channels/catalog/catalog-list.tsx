'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { Sheet } from '@/components/ui/sheet';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatNumber, formatRelative } from '@/lib/utils';
import { FormError, NoAccess, type Paginated } from '../shared';

export interface Catalog {
  id: string;
  name: string;
  source: 'MANUAL' | 'SHOPIFY' | 'WOOCOMMERCE';
  integrationId: string | null;
  channelId: string | null;
  metaCatalogId: string | null;
  currency: string;
  lastSyncedAt: string | null;
  lastMetaSyncAt: string | null;
  syncStatus: string | null;
  syncError: string | null;
  productCount: number;
}

interface IntegrationOption {
  id: string;
  name: string;
  provider: string;
  status: string;
}

export function syncLabel(status: string | null): string | null {
  return status ? status.replace(/^(SHOPIFY|META)_/, '') : null;
}

function CreateCatalogSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { can } = useAuth();
  const [name, setName] = useState('');
  const [source, setSource] = useState<'MANUAL' | 'SHOPIFY'>('MANUAL');
  const [integrationId, setIntegrationId] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [error, setError] = useState<string | null>(null);
  const shops = useQuery({
    queryKey: ['integrations'],
    queryFn: () => apiFetch<IntegrationOption[]>('/integrations'),
    enabled: open && source === 'SHOPIFY' && can('integrations:read'),
  });
  const shopify = (shops.data ?? []).filter((i) => i.provider === 'SHOPIFY' && i.status === 'CONNECTED');
  const create = useMutation({
    mutationFn: () => apiFetch<Catalog>('/catalogs', { method: 'POST', json: { name: name.trim(), source, currency, integrationId: source === 'SHOPIFY' ? integrationId : undefined } }),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: ['catalogs'] });
      router.push(`/settings/catalog/${c.id}`);
    },
  });
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="New catalog" footer={<Button variant="primary" type="submit" form="new-catalog" loading={create.isPending}>Create catalog</Button>}>
      <form
        id="new-catalog"
        noValidate
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return setError('Name the catalog');
          if (source === 'SHOPIFY' && !integrationId) return setError('Choose a connected Shopify store');
          if (!/^[A-Z]{3}$/.test(currency)) return setError('Currency is a three letter code such as INR');
          setError(null);
          create.mutate();
        }}
      >
        <Field label="Name"><Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Source">
          <Select value={source} onChange={(e) => setSource(e.target.value as 'MANUAL' | 'SHOPIFY')}>
            <option value="MANUAL">Manual: add products here or by API</option>
            <option value="SHOPIFY">Shopify: import from a connected store</option>
          </Select>
        </Field>
        {source === 'SHOPIFY' ? (
          <Field label="Shopify store" hint={shops.isSuccess && shopify.length === 0 ? <>No connected store. <Link className="underline" href="/settings/integrations">Connect Shopify</Link> first.</> : undefined}>
            <Select value={integrationId} onChange={(e) => setIntegrationId(e.target.value)}>
              <option value="">Choose a store</option>
              {shopify.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </Select>
          </Field>
        ) : null}
        <Field label="Currency"><Input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} className="w-24" /></Field>
        {error ? <p role="alert" className="text-sm text-critical">{error}</p> : null}
        <FormError error={create.error} />
      </form>
    </Sheet>
  );
}

export function CatalogList() {
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ['catalogs', { page }],
    queryFn: () => apiFetch<Paginated<Catalog>>(`/catalogs?page=${page}&pageSize=25`),
    placeholderData: keepPreviousData,
    enabled: can('catalog:read'),
  });
  if (!can('catalog:read')) return <NoAccess what="catalogs" />;
  const newButton = can('catalog:manage') ? <Button variant="primary" onClick={() => setCreating(true)}>New catalog</Button> : null;
  return (
    <div className="grid gap-3">
      <div className="flex justify-end px-6">{newButton}</div>
      {list.isPending ? <SkeletonRows /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.data.items.length === 0 ? (
        <EmptyState title="No catalogs yet" body="A catalog powers product messages, carousels and cart recovery. Import from Shopify or add products manually." action={newButton ?? undefined} />
      ) : (
        <div>
          <Table>
            <THead><tr><Th>Catalog</Th><Th className="hidden sm:table-cell">Source</Th><Th className="text-right">Products</Th><Th>Sync</Th><Th className="hidden text-right md:table-cell">Last synced</Th></tr></THead>
            <TBody>
              {list.data.items.map((c) => (
                <Tr key={c.id}>
                  <Td><Link href={`/settings/catalog/${c.id}`} className="run-in hover:underline">{c.name}</Link></Td>
                  <Td className="hidden text-ink-soft sm:table-cell">{c.source.toLowerCase()}</Td>
                  <Td className="text-right tabular-nums">{formatNumber(c.productCount)}</Td>
                  <Td>{c.syncStatus ? <StatusBadge status={syncLabel(c.syncStatus)} /> : <span className="text-ink-muted">Not synced</span>}</Td>
                  <Td className="hidden text-right tabular-nums text-ink-soft md:table-cell">{formatRelative(c.lastSyncedAt ?? c.lastMetaSyncAt)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
        </div>
      )}
      <CreateCatalogSheet open={creating} onOpenChange={setCreating} />
    </div>
  );
}
