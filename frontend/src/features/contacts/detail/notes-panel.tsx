'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { LoadMore } from '@/components/ui/pagination';
import { Skeleton } from '@/components/ui/states';
import { apiFetch, describeError } from '@/lib/api/client';
import { formatDateTime } from '@/lib/utils';
import { contactKeys } from '../api';
import { SectionHead } from '../shared';
import type { Note, Paginated } from '../types';

export function NotesPanel({ contactId, canWrite }: { contactId: string; canWrite: boolean }) {
  const queryClient = useQueryClient();
  const [size, setSize] = useState(10);
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const notes = useQuery({
    queryKey: [...contactKeys.notes(contactId), size],
    queryFn: () => apiFetch<Paginated<Note>>(`/contacts/${contactId}/notes?pageSize=${size}`),
    placeholderData: (prev) => prev,
  });
  const add = useMutation({
    mutationFn: (text: string) => apiFetch<Note>(`/contacts/${contactId}/notes`, { method: 'POST', json: { body: text } }),
    onSuccess: () => {
      setBody('');
      setError(null);
      void queryClient.invalidateQueries({ queryKey: contactKeys.notes(contactId) });
      void queryClient.invalidateQueries({ queryKey: contactKeys.timeline(contactId) });
    },
    onError: (e) => setError(describeError(e)),
  });

  return (
    <section aria-labelledby="notes-head" className="grid gap-2">
      <SectionHead id="notes-head" title="Notes" />
      {canWrite ? (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const text = body.trim();
            if (!text) {
              setError('Write the note first');
              return;
            }
            if (!add.isPending) add.mutate(text);
          }}
        >
          <Textarea aria-label="New note" aria-invalid={error ? true : undefined} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} placeholder="Only your team sees notes" className="min-h-16" />
          {error ? (
            <p role="alert" className="text-2xs font-medium text-critical">
              {error}
            </p>
          ) : null}
          <div>
            <Button type="submit" size="sm" loading={add.isPending}>
              Add note
            </Button>
          </div>
        </form>
      ) : null}
      {notes.isPending ? (
        <Skeleton className="h-12 w-full" />
      ) : notes.isError ? (
        <p className="text-sm text-critical">Notes did not load.</p>
      ) : notes.data.items.length === 0 ? (
        <p className="text-sm text-ink-muted">No notes yet.</p>
      ) : (
        <>
          <ol className="divide-y divide-rule">
            {notes.data.items.map((n) => (
              <li key={n.id} className="grid gap-0.5 py-2">
                <p className="whitespace-pre-wrap break-words text-sm">{n.body}</p>
                <time className="text-2xs tabular-nums text-ink-muted" dateTime={n.createdAt}>
                  {formatDateTime(n.createdAt)}
                </time>
              </li>
            ))}
          </ol>
          <LoadMore hasMore={notes.data.hasMore} loading={notes.isFetching} onLoad={() => setSize((s) => Math.min(200, s + 20))} />
        </>
      )}
    </section>
  );
}
