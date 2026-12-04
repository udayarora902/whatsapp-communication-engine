'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '@/components/ui/menu';
import { apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatNumber } from '@/lib/utils';
import { contactKeys, useTags } from '../api';
import { OPT_IN_LABELS, OPT_IN_STATUSES, type OptInStatus } from '../types';

interface BulkBody {
  addTagIds?: string[];
  removeTagIds?: string[];
  optInStatus?: OptInStatus;
}

// The API has no bulk delete, so deletes run a few at a time to stay polite to the server.
async function deleteMany(ids: string[]): Promise<{ deleted: number; failed: number }> {
  let deleted = 0;
  let failed = 0;
  for (let i = 0; i < ids.length; i += 5) {
    const results = await Promise.allSettled(ids.slice(i, i + 5).map((id) => apiFetch(`/contacts/${id}`, { method: 'DELETE' })));
    for (const r of results) {
      if (r.status === 'fulfilled') deleted += 1;
      else failed += 1;
    }
  }
  return { deleted, failed };
}

export function BulkActions({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const { can } = useAuth();
  const tags = useTags();
  const queryClient = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const count = formatNumber(ids.length);

  const update = useMutation({
    mutationFn: (body: BulkBody) => apiFetch<{ matched: number }>('/contacts/bulk', { method: 'POST', json: { ids, ...body } }),
    onSuccess: (res) => {
      toast.success(`Updated ${formatNumber(res?.matched ?? ids.length)} contacts`);
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
      void queryClient.invalidateQueries({ queryKey: contactKeys.tags });
    },
    onError: (e) => toast.error(describeError(e)),
  });
  const remove = useMutation({
    mutationFn: () => deleteMany(ids),
    onSuccess: ({ deleted, failed }) => {
      if (failed > 0) toast.error(`Deleted ${deleted}; ${failed} could not be deleted. Try those again.`);
      else toast.success(`Deleted ${formatNumber(deleted)} contacts`);
      setConfirmDelete(false);
      onDone();
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
    },
  });
  const busy = update.isPending || remove.isPending;

  return (
    <div role="region" aria-label="Bulk actions" className="flex flex-wrap items-center gap-2 border-b border-rule bg-spot-tint/60 px-4 py-2 lg:px-6">
      <span className="text-sm font-semibold tabular-nums">{count} selected</span>
      <Button variant="ghost" size="sm" onClick={onDone}>
        Clear
      </Button>
      <span className="mx-1 h-5 w-px bg-rule-strong" aria-hidden />
      {can('contacts:write') ? (
        <>
          <TagMenu label="Add tag" disabled={busy} tags={tags.data ?? []} onPick={(id) => update.mutate({ addTagIds: [id] })} />
          <TagMenu label="Remove tag" disabled={busy} tags={tags.data ?? []} onPick={(id) => update.mutate({ removeTagIds: [id] })} />
          <Menu>
            <MenuTrigger asChild>
              <Button size="sm" disabled={busy}>
                Set consent <ChevronDown />
              </Button>
            </MenuTrigger>
            <MenuContent align="start">
              {OPT_IN_STATUSES.map((s) => (
                <MenuItem key={s} onSelect={() => update.mutate({ optInStatus: s })}>
                  {OPT_IN_LABELS[s]}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        </>
      ) : null}
      {can('contacts:delete') ? (
        <Button size="sm" variant="danger" className="ml-auto" disabled={busy} onClick={() => setConfirmDelete(true)}>
          <Trash2 /> Delete
        </Button>
      ) : null}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${count} contacts?`}
        body="They leave every list, segment and future campaign. A deleted contact can be restored by an admin through the API."
        confirmLabel={`Delete ${count} contacts`}
        onConfirm={() => remove.mutate()}
        pending={remove.isPending}
      />
    </div>
  );
}

function TagMenu({ label, tags, onPick, disabled }: { label: string; tags: Array<{ id: string; name: string }>; onPick: (id: string) => void; disabled: boolean }) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button size="sm" disabled={disabled}>
          {label} <ChevronDown />
        </Button>
      </MenuTrigger>
      <MenuContent align="start" className="max-h-72 overflow-y-auto">
        <MenuLabel>{label}</MenuLabel>
        {tags.length === 0 ? <p className="px-2 py-1.5 text-sm text-ink-muted">Create tags from a contact first</p> : null}
        {tags.map((t) => (
          <MenuItem key={t.id} onSelect={() => onPick(t.id)}>
            <span className="truncate">{t.name}</span>
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}
