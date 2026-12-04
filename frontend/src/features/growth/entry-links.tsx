'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Copy, Pencil, QrCode, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { copyText, toastError, type Paginated } from '@/features/channels/shared';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatNumber } from '@/lib/utils';
import { useGrowthMutation, type EntryLink } from './api';
import { EntryLinkSheet } from './entry-link-form';
import { QrPreview } from './qr-preview';

export function EntryLinks() {
  const { can } = useAuth();
  const manage = can('growth:manage');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<EntryLink | 'new' | null>(null);
  const [qrFor, setQrFor] = useState<EntryLink | null>(null);
  const [deleting, setDeleting] = useState<EntryLink | null>(null);
  const list = useQuery({
    queryKey: ['growth', 'links', page],
    queryFn: () => apiFetch<Paginated<EntryLink>>(`/growth/links?page=${page}&pageSize=25`),
    placeholderData: keepPreviousData,
  });
  const remove = useGrowthMutation<void>('links', 'DELETE', deleting?.id);
  const newButton = manage ? <Button variant="primary" onClick={() => setEditing('new')}>New entry link</Button> : null;

  return (
    <div className="grid gap-3">
      <div className="flex justify-end">{newButton}</div>
      {list.isPending ? <SkeletonRows /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.data.items.length === 0 ? (
        <EmptyState title="No entry links yet" body="Put a link or QR code on Instagram, packaging or in store. Each chat it starts is tagged with its source." action={newButton ?? undefined} />
      ) : (
        <div>
          <Table>
            <THead>
              <tr><Th>Link</Th><Th className="text-right">Clicks</Th><Th className="text-right">Chats</Th><Th className="w-36"><span className="sr-only">Actions</span></Th></tr>
            </THead>
            <TBody>
              {list.data.items.map((l) => (
                <Tr key={l.id}>
                  <Td>
                    <span className="run-in">{l.name}</span>
                    {!l.isActive ? <Badge className="ml-2">inactive</Badge> : null}
                    <p className="break-all text-2xs tabular-nums text-ink-soft">{l.shortUrl}</p>
                  </Td>
                  <Td className="text-right tabular-nums">{formatNumber(l.clickCount)}</Td>
                  <Td className="text-right tabular-nums">{formatNumber(l.conversationCount)}</Td>
                  <Td>
                    <div className="flex justify-end gap-0.5">
                      <Button variant="ghost" size="icon" aria-label={`Copy short link for ${l.name}`} onClick={() => copyText(l.shortUrl, 'Short link copied')}><Copy /></Button>
                      <Button variant="ghost" size="icon" aria-label={`Show QR code for ${l.name}`} onClick={() => setQrFor(l)}><QrCode /></Button>
                      {manage ? <Button variant="ghost" size="icon" aria-label={`Edit ${l.name}`} onClick={() => setEditing(l)}><Pencil /></Button> : null}
                      {manage ? <Button variant="ghost" size="icon" aria-label={`Delete ${l.name}`} onClick={() => setDeleting(l)}><Trash2 /></Button> : null}
                    </div>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
        </div>
      )}
      {editing ? (
        <EntryLinkSheet
          key={editing === 'new' ? 'new' : editing.id}
          link={editing === 'new' ? null : editing}
          open
          onOpenChange={(o) => !o && setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            setQrFor(saved);
          }}
        />
      ) : null}
      <Dialog open={!!qrFor} onOpenChange={(o) => !o && setQrFor(null)} title={qrFor?.name ?? 'QR code'} description={qrFor?.shortUrl}>
        {qrFor ? (
          <div className="grid gap-3">
            <QrPreview link={qrFor} />
            <Button size="sm" className="justify-self-start" onClick={() => copyText(qrFor.shortUrl, 'Short link copied')}>Copy short link</Button>
          </div>
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'link'}?`}
        body="The short link and every printed QR code for it stop working. Past chats keep their source."
        confirmLabel="Delete link"
        pending={remove.isPending}
        onConfirm={() => remove.mutate(undefined, { onSuccess: () => { setDeleting(null); toast.success('Link deleted'); }, onError: toastError })}
      />
    </div>
  );
}
