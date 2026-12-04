'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, Skeleton, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useDebounced } from '@/hooks/use-debounced';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatDateTime, formatMoneyMinor } from '@/lib/utils';
import { useChannels } from '../api';
import { FormError, NoAccess, RuledFigures, Section, toastError, type Paginated } from '../shared';
import { syncLabel, type Catalog } from './catalog-list';

interface Product {
  id: string;
  retailerId: string;
  title: string;
  priceMinor: number;
  salePriceMinor: number | null;
  currency: string;
  availability: string;
  inventory: number | null;
  isActive: boolean;
  metaSyncedAt: string | null;
}

// Meta sync errors are stored as one summary line; split it so each rejected item reads on its own.
function errorItems(summary: string): { head: string; items: string[] } {
  const [head, rest] = summary.split(/:\s(.+)/s);
  return { head: head ?? summary, items: rest ? rest.split('; ').filter(Boolean) : [] };
}

function MetaLinkForm({ catalog, onDone }: { catalog: Catalog; onDone: (c: Catalog) => void }) {
  const channels = useChannels();
  const meta = (channels.data ?? []).filter((c) => c.provider === 'META_CLOUD');
  const [channelId, setChannelId] = useState(catalog.channelId ?? '');
  const [metaCatalogId, setMetaCatalogId] = useState(catalog.metaCatalogId ?? '');
  const [error, setError] = useState<string | null>(null);
  const link = useMutation({
    mutationFn: () => apiFetch<Catalog>(`/catalogs/${catalog.id}/meta-link`, { method: 'PUT', json: { channelId, metaCatalogId } }),
    onSuccess: (c) => { onDone(c); toast.success('Linked to the Meta catalog'); },
  });
  return (
    <form
      noValidate
      className="grid max-w-xl gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!channelId) return setError('Choose a Cloud API number');
        if (!/^\d{5,25}$/.test(metaCatalogId)) return setError('The Meta catalog id is 5 to 25 digits');
        setError(null);
        link.mutate();
      }}
    >
      <Field label="WhatsApp number">
        <Select value={channelId} onChange={(e) => setChannelId(e.target.value)}>
          <option value="">Choose a number</option>
          {meta.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </Field>
      <Field label="Meta catalog id"><Input inputMode="numeric" value={metaCatalogId} onChange={(e) => setMetaCatalogId(e.target.value.trim())} /></Field>
      <div className="grid gap-2 sm:col-span-2">
        {error ? <p role="alert" className="text-sm text-critical">{error}</p> : null}
        <FormError error={link.error} />
        <div><Button type="submit" loading={link.isPending}>{catalog.metaCatalogId ? 'Update link' : 'Link catalog'}</Button></div>
      </div>
    </form>
  );
}

export function CatalogDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const key = ['catalogs', id];
  const catalog = useQuery({
    queryKey: key,
    queryFn: () => apiFetch<Catalog>(`/catalogs/${id}`),
    enabled: can('catalog:read'),
    // Syncs run in the worker; poll while one is in progress so the status settles on its own.
    refetchInterval: (q) => (q.state.data?.syncStatus?.endsWith('SYNCING') ? 3_000 : false),
  });
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [page, setPage] = useState(1);
  const products = useQuery({
    queryKey: ['catalogs', id, 'products', q, page],
    queryFn: () => apiFetch<Paginated<Product>>(`/catalogs/${id}/products?page=${page}&pageSize=25${q ? `&search=${encodeURIComponent(q)}` : ''}`),
    placeholderData: keepPreviousData,
    enabled: can('catalog:read'),
  });
  const queued = (label: string) => () => { toast.success(label); void qc.invalidateQueries({ queryKey: key }); };
  const shopifySync = useMutation({ mutationFn: () => apiFetch(`/catalogs/${id}/sync`, { method: 'POST' }), onSuccess: queued('Shopify import queued'), onError: toastError });
  const metaSync = useMutation({ mutationFn: () => apiFetch(`/catalogs/${id}/meta-sync`, { method: 'POST', json: {} }), onSuccess: queued('Meta sync queued'), onError: toastError });
  const unlink = useMutation({ mutationFn: () => apiFetch<Catalog>(`/catalogs/${id}/meta-link`, { method: 'DELETE' }), onSuccess: (c) => qc.setQueryData(key, c), onError: toastError });

  if (!can('catalog:read')) return <NoAccess what="catalogs" />;
  if (catalog.isPending) return <div className="p-6"><Skeleton className="h-60 w-full" /></div>;
  if (catalog.isError) return <ErrorState error={catalog.error} onRetry={() => catalog.refetch()} />;
  const c = catalog.data;
  const manage = can('catalog:manage');
  const failure = c.syncError ? errorItems(c.syncError) : null;

  return (
    <div className="grid gap-6 pb-10">
      <PageHeader
        title={c.name}
        description={<span className="flex items-center gap-2">{c.source.toLowerCase()} catalog in {c.currency}{c.syncStatus ? <StatusBadge status={syncLabel(c.syncStatus)} /> : null}</span>}
        actions={
          <>
            <Link href="/settings/catalog" className="text-sm text-spot underline">All catalogs</Link>
            {manage && c.source === 'SHOPIFY' ? <Button size="sm" onClick={() => shopifySync.mutate()} loading={shopifySync.isPending}>Import from Shopify</Button> : null}
            {manage && c.metaCatalogId ? <Button size="sm" variant="primary" onClick={() => metaSync.mutate()} loading={metaSync.isPending}>Sync to Meta</Button> : null}
          </>
        }
      />
      <div className="grid max-w-5xl gap-8 px-6">
        <Section title="Sync">
          <RuledFigures
            className="max-w-xl"
            rows={[
              ['Products', String(c.productCount)],
              ['Shopify import', c.source === 'SHOPIFY' ? (c.lastSyncedAt ? formatDateTime(c.lastSyncedAt) : 'Never') : 'Not a Shopify catalog'],
              ['Meta catalog', c.metaCatalogId ?? 'Not linked'],
              ['Last Meta sync', c.lastMetaSyncAt ? formatDateTime(c.lastMetaSyncAt) : 'Never'],
            ]}
          />
          {failure ? (
            <div role="alert" className="grid max-w-3xl gap-1 border-l-2 border-critical pl-3 text-sm">
              <p className="font-medium text-critical">{failure.head}</p>
              {failure.items.length > 0 ? <ul className="list-disc pl-4 text-2xs">{failure.items.map((item, i) => <li key={i}>{item}</li>)}</ul> : null}
            </div>
          ) : null}
        </Section>
        {manage ? (
          <Section title="Meta commerce catalog" actions={c.metaCatalogId ? <Button size="sm" variant="danger" onClick={() => unlink.mutate()} loading={unlink.isPending}>Unlink</Button> : null}>
            <p className="max-w-[65ch] text-sm text-ink-soft">Link the catalog in Commerce Manager that your WhatsApp number uses. Sync pushes every product to it so product messages show current prices.</p>
            <MetaLinkForm key={`${c.channelId}-${c.metaCatalogId}`} catalog={c} onDone={(next) => qc.setQueryData(key, next)} />
          </Section>
        ) : null}
        <Section title="Products" actions={<Input aria-label="Search products" placeholder="Search title, id or brand" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="w-60" />}>
          {products.isPending ? <SkeletonRows rows={4} /> : products.isError ? <ErrorState error={products.error} onRetry={() => products.refetch()} /> : products.data.items.length === 0 ? (
            <EmptyState title={q ? 'No products match' : 'No products yet'} body={q ? 'Try another title, retailer id or brand.' : c.source === 'SHOPIFY' ? 'Run an import from Shopify to bring in your products.' : 'Add products with the API or a bulk import.'} />
          ) : (
            <div className={products.isPlaceholderData ? 'opacity-60' : undefined}>
              <Table>
                <THead><tr><Th>Product</Th><Th className="text-right">Price</Th><Th className="hidden sm:table-cell">Availability</Th><Th className="hidden md:table-cell">On Meta</Th></tr></THead>
                <TBody>
                  {products.data.items.map((p) => (
                    <Tr key={p.id}>
                      <Td><span className="font-medium">{p.title}</span><span className="ml-2 text-2xs tabular-nums text-ink-muted">{p.retailerId}</span></Td>
                      <Td className="text-right tabular-nums">{formatMoneyMinor(p.salePriceMinor ?? p.priceMinor, p.currency)}</Td>
                      <Td className="hidden text-ink-soft sm:table-cell">{p.isActive ? p.availability : 'inactive'}</Td>
                      <Td className="hidden tabular-nums text-ink-soft md:table-cell">{p.metaSyncedAt ? formatDateTime(p.metaSyncedAt) : 'Not synced'}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
              <Pagination page={page} pageSize={25} total={products.data.total} onPage={setPage} />
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}
