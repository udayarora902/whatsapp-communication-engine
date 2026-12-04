'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Code, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { copyText, NoAccess, toastError, type Paginated } from '@/features/channels/shared';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { useGrowthMutation, type Widget } from './api';
import { WidgetSheet } from './widget-form';

function EmbedDialog({ widget, onClose }: { widget: Widget; onClose: () => void }) {
  const embed = useQuery({ queryKey: ['growth', 'widgets', widget.id, 'embed'], queryFn: () => apiFetch<{ scriptUrl: string; html: string }>(`/growth/widgets/${widget.id}/embed`) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Embed ${widget.name}`} description="Paste this before the closing body tag on every page of the allowed sites.">
      {embed.isPending ? <SkeletonRows rows={1} /> : embed.isError ? <ErrorState error={embed.error} onRetry={() => embed.refetch()} /> : (
        <div className="grid gap-2">
          <pre className="overflow-x-auto whitespace-pre-wrap break-all bg-paper-sunk p-3 text-2xs" aria-label="Embed snippet">{embed.data.html}</pre>
          <Button size="sm" variant="primary" className="justify-self-start" onClick={() => copyText(embed.data.html, 'Snippet copied')}>Copy snippet</Button>
        </div>
      )}
    </Dialog>
  );
}

export function Widgets() {
  const { can } = useAuth();
  const manage = can('growth:manage');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Widget | 'new' | null>(null);
  const [embedFor, setEmbedFor] = useState<Widget | null>(null);
  const [deleting, setDeleting] = useState<Widget | null>(null);
  const list = useQuery({
    queryKey: ['growth', 'widgets', page],
    queryFn: () => apiFetch<Paginated<Widget>>(`/growth/widgets?page=${page}&pageSize=25`),
    placeholderData: keepPreviousData,
    enabled: manage,
  });
  const remove = useGrowthMutation<void>('widgets', 'DELETE', deleting?.id);

  // The API serves widgets only to members who can manage growth, including the list.
  if (!manage) return <NoAccess what="website widgets" />;
  const newButton = <Button variant="primary" onClick={() => setEditing('new')}>New widget</Button>;
  return (
    <div className="grid gap-3">
      <div className="flex justify-end">{newButton}</div>
      {list.isPending ? <SkeletonRows /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.data.items.length === 0 ? (
        <EmptyState title="No website widgets yet" body="Add a WhatsApp chat button to your store so visitors can message you in one tap." action={newButton} />
      ) : (
        <div>
          <Table>
            <THead><tr><Th>Widget</Th><Th className="hidden sm:table-cell">Sites</Th><Th className="w-32"><span className="sr-only">Actions</span></Th></tr></THead>
            <TBody>
              {list.data.items.map((w) => (
                <Tr key={w.id}>
                  <Td>
                    <span className="inline-block size-2.5 rounded-full align-middle" style={{ backgroundColor: w.settings.brandColor }} aria-hidden />
                    <span className="run-in ml-2">{w.name}</span>
                    {!w.isActive ? <Badge className="ml-2">inactive</Badge> : null}
                  </Td>
                  <Td className="hidden break-all text-ink-soft sm:table-cell">{w.allowedOrigins.join(', ')}</Td>
                  <Td>
                    <div className="flex justify-end gap-0.5">
                      <Button variant="ghost" size="icon" aria-label={`Embed code for ${w.name}`} onClick={() => setEmbedFor(w)}><Code /></Button>
                      <Button variant="ghost" size="icon" aria-label={`Edit ${w.name}`} onClick={() => setEditing(w)}><Pencil /></Button>
                      <Button variant="ghost" size="icon" aria-label={`Delete ${w.name}`} onClick={() => setDeleting(w)}><Trash2 /></Button>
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
        <WidgetSheet
          key={editing === 'new' ? 'new' : editing.id}
          widget={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(w) => { const created = editing === 'new'; setEditing(null); if (created) setEmbedFor(w); }}
        />
      ) : null}
      {embedFor ? <EmbedDialog widget={embedFor} onClose={() => setEmbedFor(null)} /> : null}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'widget'}?`}
        body="The button disappears from every site that embeds it."
        confirmLabel="Delete widget"
        pending={remove.isPending}
        onConfirm={() => remove.mutate(undefined, { onSuccess: () => { setDeleting(null); toast.success('Widget deleted'); }, onError: toastError })}
      />
    </div>
  );
}
