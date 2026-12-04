'use client';

import { Download, Plus, Upload } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, buttonVariants } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { useUrlState } from '@/hooks/use-url-state';
import { describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatNumber } from '@/lib/utils';
import { downloadContactsCsv, toQuery, useContacts, type ContactListParams } from '../api';
import { dayBoundary, Forbidden } from '../shared';
import { BulkActions } from './bulk-actions';
import { ContactsFilters } from './contacts-filters';
import { ContactsTable, type SortKey } from './contacts-table';
import { CreateContactSheet } from './create-contact-sheet';

const PAGE_SIZE = 50;
const SORT_KEYS: SortKey[] = ['createdAt', 'fullName', 'lastMessageAt', 'updatedAt'];

export function ContactsPage() {
  const { can } = useAuth();
  const url = useUrlState();
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);

  const sortParam = url.get('sort') as SortKey;
  const sortBy: SortKey = SORT_KEYS.includes(sortParam) ? sortParam : 'createdAt';
  const sortOrder = url.get('order') === 'asc' ? 'asc' : 'desc';
  const page = Math.max(1, Number(url.get('page', '1')) || 1);
  const dateBy = url.get('dateBy') === 'updated' ? 'updated' : 'created';

  const filters: ContactListParams = {
    search: url.get('q') || undefined,
    tagIds: url.get('tags') || undefined,
    optInStatus: url.get('optIn') || undefined,
    [`${dateBy}From`]: dayBoundary(url.get('from'), 'start'),
    [`${dateBy}To`]: dayBoundary(url.get('to'), 'end'),
  };
  const contacts = useContacts({ ...filters, sortBy, sortOrder, page, pageSize: PAGE_SIZE }, can('contacts:read'));

  // A selection only makes sense for the rows on screen; it is tied to the view it was made in, so
  // changing filters, sort or page drops it without an effect.
  const viewKey = toQuery({ ...filters, page, sortBy, sortOrder });
  const [selection, setSelection] = useState<{ view: string; ids: Set<string> }>({ view: viewKey, ids: new Set() });
  const selected = selection.view === viewKey ? selection.ids : new Set<string>();
  const setSelected = (update: Set<string> | ((prev: Set<string>) => Set<string>)) =>
    setSelection({ view: viewKey, ids: typeof update === 'function' ? update(selected) : update });

  if (!can('contacts:read')) return <Forbidden what="contacts" />;

  const items = contacts.data?.items ?? [];
  const filtered = Object.values(filters).some(Boolean);
  const selectable = can('contacts:write') || can('contacts:delete');

  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadContactsCsv(toQuery(filters));
    } catch (e) {
      toast.error(describeError(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader
        title="Contacts"
        description={contacts.data ? `${formatNumber(contacts.data.total)} ${filtered ? 'match these filters' : 'people in this workspace'}` : 'Everyone you can message, with their consent and tags.'}
        actions={
          <>
            <Link href="/contacts/segments" className={buttonVariants({ variant: 'ghost' })}>
              Segments
            </Link>
            {can('contacts:export') ? (
              <Button onClick={exportCsv} loading={exporting}>
                <Download /> Export CSV
              </Button>
            ) : null}
            {can('contacts:import') ? (
              <Link href="/contacts/import" className={buttonVariants({ variant: 'secondary' })}>
                <Upload /> Import CSV
              </Link>
            ) : null}
            {can('contacts:write') ? (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus /> New contact
              </Button>
            ) : null}
          </>
        }
      />
      <ContactsFilters />
      {selected.size > 0 ? <BulkActions ids={[...selected]} onDone={() => setSelected(new Set())} /> : null}
      <section aria-label="Contact list" aria-busy={contacts.isFetching} className="flex-1 bg-sheet">
        {contacts.isPending ? (
          <SkeletonRows rows={8} />
        ) : contacts.isError && !contacts.data ? (
          <ErrorState error={contacts.error} onRetry={() => contacts.refetch()} />
        ) : items.length === 0 ? (
          filtered ? (
            <EmptyState
              title="No contacts match"
              body="Nobody matches these filters. Loosen the search or clear a filter."
              action={<Button onClick={() => url.set({ q: null, tags: null, optIn: null, from: null, to: null })}>Clear filters</Button>}
            />
          ) : (
            <EmptyState
              title="No contacts yet"
              body="Import a CSV of customers who agreed to hear from you, or add one person by hand. Contacts who message your number appear here on their own."
              action={
                can('contacts:import') ? (
                  <Link href="/contacts/import" className={buttonVariants({ variant: 'primary' })}>
                    Import a CSV
                  </Link>
                ) : undefined
              }
            />
          )
        ) : (
          <>
            <ContactsTable
              items={items}
              selected={selected}
              selectable={selectable}
              onToggle={(id) =>
                setSelected((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              onToggleAll={(checked) => setSelected(checked ? new Set(items.map((c) => c.id)) : new Set())}
              sortBy={sortBy}
              sortOrder={sortOrder}
              onSort={(key) => url.set({ sort: key, order: sortBy === key && sortOrder === 'desc' ? 'asc' : 'desc' })}
            />
            <Pagination page={page} pageSize={PAGE_SIZE} total={contacts.data?.total ?? 0} onPage={(p) => url.set({ page: p }, { resetPage: false })} />
          </>
        )}
      </section>
      <CreateContactSheet open={creating} onOpenChange={setCreating} />
    </div>
  );
}
