'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { LoadMore } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { useAuth } from '@/lib/auth/auth-context';
import { fetchConversations, inboxKeys, type InboxFilters } from './api';
import { BoxedConversationRow, ConversationRow } from './conversation-row';
import { needsAttention } from './format';
import { useSlow } from './use-slow';

interface Props {
  filters: InboxFilters;
  filtersActive: boolean;
  onClearFilters: () => void;
  selectedId: string | null;
  hrefFor: (id: string) => string;
  typing: Record<string, number>;
}

function isEditable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)));
}

export function ConversationList({ filters, filtersActive, onClearFilters, selectedId, hrefFor, typing }: Props) {
  const { can } = useAuth();
  const query = useInfiniteQuery({
    queryKey: inboxKeys.list(filters),
    queryFn: ({ pageParam }) => fetchConversations(filters, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : undefined),
  });
  const slow = useSlow(query.isPending);

  // Urgent rows lead, then everything else in server order; a row appears once even if a live
  // update and a page load both delivered it.
  const ordered = useMemo(() => {
    const seen = new Set<string>();
    const flat = (query.data?.pages ?? []).flatMap((p) => p.items).filter((c) => !seen.has(c.id) && seen.add(c.id));
    return [...flat.filter(needsAttention), ...flat.filter((c) => !needsAttention(c))];
  }, [query.data]);

  const refs = useRef(new Map<string, HTMLAnchorElement>());
  const [focusId, setFocusId] = useState<string | null>(null);
  const activeId = focusId && ordered.some((c) => c.id === focusId) ? focusId : (selectedId ?? ordered[0]?.id ?? null);

  const move = (delta: number | 'first' | 'last') => {
    if (ordered.length === 0) return;
    const current = ordered.findIndex((c) => c.id === activeId);
    const next =
      delta === 'first' ? 0 : delta === 'last' ? ordered.length - 1 : Math.max(0, Math.min(ordered.length - 1, current + delta));
    const id = ordered[next]?.id;
    if (!id) return;
    setFocusId(id);
    refs.current.get(id)?.focus();
  };
  const moveRef = useRef(move);
  useEffect(() => {
    moveRef.current = move;
  });

  // j and k work from anywhere in the inbox except while typing.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditable(e.target)) return;
      if (e.key === 'j') moveRef.current(1);
      else if (e.key === 'k') moveRef.current(-1);
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const onRowKey = (e: KeyboardEvent<HTMLAnchorElement>) => {
    const map: Record<string, number | 'first' | 'last'> = { ArrowDown: 1, ArrowUp: -1, Home: 'first', End: 'last' };
    const delta = map[e.key];
    if (delta === undefined) return;
    e.preventDefault();
    move(delta);
  };

  if (query.isPending) {
    return (
      <div>
        <SkeletonRows rows={8} />
        {slow ? <p className="px-4 py-2 text-sm text-ink-muted" role="status">Still loading. The connection seems slow.</p> : null}
      </div>
    );
  }
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (ordered.length === 0) {
    return filtersActive ? (
      <EmptyState
        title="Nothing matches these filters"
        body="Try a different search or widen the filters."
        action={<Button size="sm" onClick={onClearFilters}>Clear filters</Button>}
      />
    ) : (
      <EmptyState
        title="No open conversations"
        body="When customers message your WhatsApp number, their conversations land here for your team to answer. Resolved ones stay under the Resolved status."
        action={
          can('channels:manage') ? (
            <Link href="/settings/channels" className={buttonVariants({ size: 'sm' })}>Connect a WhatsApp number</Link>
          ) : null
        }
      />
    );
  }

  const rowProps = (id: string) => ({
    href: hrefFor(id),
    selected: id === selectedId,
    focusable: id === activeId,
    typing: Boolean(typing[id]),
    onFocus: () => setFocusId(id),
    onKeyDown: onRowKey,
    ref: (el: HTMLAnchorElement | null) => {
      if (el) refs.current.set(id, el);
      else refs.current.delete(id);
    },
  });

  return (
    <div>
      <ul aria-label="Conversations" aria-describedby="inbox-keys-hint">
        {ordered.map((c) =>
          needsAttention(c) ? (
            <BoxedConversationRow key={c.id} conversation={c} {...rowProps(c.id)} />
          ) : (
            <ConversationRow key={c.id} conversation={c} {...rowProps(c.id)} />
          ),
        )}
      </ul>
      <p id="inbox-keys-hint" className="sr-only">Use J and K or the arrow keys to move between conversations, Enter to open.</p>
      <LoadMore hasMore={Boolean(query.hasNextPage)} loading={query.isFetchingNextPage} onLoad={() => void query.fetchNextPage()} />
      {query.isFetchNextPageError ? <p role="alert" className="px-4 pb-3 text-sm text-critical">More conversations did not load. Try again.</p> : null}
    </div>
  );
}
