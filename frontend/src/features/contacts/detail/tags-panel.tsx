'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiFetch, describeError } from '@/lib/api/client';
import { contactKeys, useTags } from '../api';
import { SectionHead, TagChip } from '../shared';
import type { Tag } from '../types';

export function TagsPanel({ contactId, tags, canWrite }: { contactId: string; tags: Tag[]; canWrite: boolean }) {
  const queryClient = useQueryClient();
  const all = useTags();
  const listId = useId();
  const [name, setName] = useState('');
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: contactKeys.detail(contactId) });
    void queryClient.invalidateQueries({ queryKey: contactKeys.tags });
    void queryClient.invalidateQueries({ queryKey: contactKeys.timeline(contactId) });
  };

  // Unknown names create the tag, so typing a new word is how a tag is made.
  const add = useMutation({
    mutationFn: (tagName: string) => apiFetch(`/contacts/${contactId}/tags`, { method: 'POST', json: { tagNames: [tagName] } }),
    onSuccess: () => {
      setName('');
      refresh();
    },
    onError: (e) => toast.error(describeError(e)),
  });
  const remove = useMutation({
    mutationFn: (tagId: string) => apiFetch(`/contacts/${contactId}/tags/${tagId}`, { method: 'DELETE' }),
    onSuccess: refresh,
    onError: (e) => toast.error(describeError(e)),
  });

  const trimmed = name.trim();
  return (
    <section aria-labelledby="tags-head" className="grid gap-2">
      <SectionHead id="tags-head" title="Tags" />
      {tags.length === 0 ? <p className="text-sm text-ink-muted">No tags. Tags group contacts for filters, segments and campaigns.</p> : null}
      <ul className="flex flex-wrap gap-1.5">
        {tags.map((t) => (
          <li key={t.id}>
            <TagChip tag={t}>
              {canWrite ? (
                <button
                  type="button"
                  className="-mr-0.5 rounded-sm text-ink-muted hover:text-critical disabled:opacity-50"
                  aria-label={`Remove tag ${t.name}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(t.id)}
                >
                  <X className="size-3" />
                </button>
              ) : null}
            </TagChip>
          </li>
        ))}
      </ul>
      {canWrite ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmed && !add.isPending) add.mutate(trimmed);
          }}
        >
          <Input aria-label="Tag name" list={listId} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Add a tag" />
          <datalist id={listId}>
            {all.data?.filter((t) => !tags.some((x) => x.id === t.id)).map((t) => <option key={t.id} value={t.name} />)}
          </datalist>
          <Button type="submit" disabled={!trimmed} loading={add.isPending}>
            Add
          </Button>
        </form>
      ) : null}
    </section>
  );
}
