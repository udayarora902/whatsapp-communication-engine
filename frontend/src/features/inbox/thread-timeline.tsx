'use client';

import type { UseInfiniteQueryResult, InfiniteData } from '@tanstack/react-query';
import { ArrowDown } from 'lucide-react';
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { dayKey, dayLabel } from './format';
import { MessageBubble, NoteItem } from './message-bubble';
import type { CursorPage, Message, Note } from './types';

type Item = { kind: 'message'; at: string; message: Message } | { kind: 'note'; at: string; note: Note };

const NEAR_BOTTOM_PX = 120;

interface Props {
  conversationId: string;
  messages: UseInfiniteQueryResult<InfiniteData<CursorPage<Message>, unknown>>;
  notes: Note[];
  typingLabel: string | null;
}

export function ThreadTimeline({ conversationId, messages, notes, typingLabel }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const prependFrom = useRef<number | null>(null);
  const lastSeen = useRef<{ conversationId: string; lastId: string | null }>({ conversationId: '', lastId: null });
  const [atBottom, setAtBottom] = useState(true);
  // The newest item when the reader scrolled away from the bottom; anything after it is unseen.
  const [leftAtId, setLeftAtId] = useState<string | null>(null);

  const items = useMemo<Item[]>(() => {
    const pages = messages.data?.pages ?? [];
    const list = pages.flatMap((p) => p.items).slice().reverse();
    const hasOlder = pages[pages.length - 1]?.hasMore ?? false;
    const oldest = list[0]?.createdAt;
    // Notes older than the loaded window wait until older messages load, so order stays honest.
    const visibleNotes = notes.filter((n) => !hasOlder || !oldest || n.createdAt >= oldest);
    const merged: Item[] = [
      ...list.map((m): Item => ({ kind: 'message', at: m.createdAt, message: m })),
      ...visibleNotes.map((n): Item => ({ kind: 'note', at: n.createdAt, note: n })),
    ];
    return merged.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }, [messages.data, notes]);

  const itemId = (item: Item) => (item.kind === 'message' ? item.message.id : item.note.id);
  const lastItem = items[items.length - 1];
  const lastId = lastItem ? itemId(lastItem) : null;
  const leftIndex = leftAtId ? items.findIndex((i) => itemId(i) === leftAtId) : -1;
  const unseen = atBottom || leftIndex === -1 ? 0 : items.length - 1 - leftIndex;
  const lastMine = lastItem?.kind === 'note' || (lastItem?.kind === 'message' && lastItem.message.direction === 'OUTBOUND');

  // Scroll rules: a new conversation opens at the latest message; loading older keeps the reader's
  // place; a new message follows the reader only if they were already at the bottom or sent it.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (prependFrom.current !== null) {
      el.scrollTop = el.scrollHeight - prependFrom.current;
      prependFrom.current = null;
      return;
    }
    const seen = lastSeen.current;
    if (seen.conversationId !== conversationId) {
      if (lastId) {
        el.scrollTop = el.scrollHeight;
        lastSeen.current = { conversationId, lastId };
      }
      return;
    }
    if (lastId && lastId !== seen.lastId) {
      lastSeen.current = { conversationId, lastId };
      if (atBottom || lastMine) el.scrollTop = el.scrollHeight;
    }
  }, [conversationId, lastId, lastMine, atBottom, items.length]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    if (near === atBottom) return;
    setAtBottom(near);
    if (!near) setLeftAtId(lastId);
  };

  const loadOlder = () => {
    const el = scroller.current;
    if (el) prependFrom.current = el.scrollHeight - el.scrollTop;
    void messages.fetchNextPage();
  };

  const toLatest = () => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
  };

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scroller} onScroll={onScroll} className="h-full overflow-y-auto px-3 py-4 sm:px-5" aria-label="Messages" role="log" aria-live="polite">
        {messages.isPending ? (
          <div className="grid gap-3" aria-label="Loading messages" role="status">
            <Skeleton className="h-12 w-2/3" />
            <Skeleton className="ml-auto h-10 w-1/2" />
            <Skeleton className="h-16 w-3/5" />
          </div>
        ) : messages.isError ? (
          <ErrorState error={messages.error} onRetry={() => void messages.refetch()} />
        ) : (
          <>
            {messages.hasNextPage ? (
              <div className="mb-3 flex justify-center">
                <Button size="sm" variant="ghost" onClick={loadOlder} loading={messages.isFetchingNextPage}>
                  Load older messages
                </Button>
              </div>
            ) : null}
            {items.length === 0 ? <p className="py-10 text-center text-sm text-ink-muted">No messages in this conversation yet.</p> : null}
            <ol className="grid gap-2.5">
              {items.map((item, i) => {
                const prev = items[i - 1];
                const newDay = !prev || dayKey(prev.at) !== dayKey(item.at);
                const key = item.kind === 'message' ? item.message.id : `note-${item.note.id}`;
                return (
                  <Fragment key={key}>
                    {newDay ? (
                      <li className="my-2 flex items-center gap-3" aria-hidden={false}>
                        <span className="h-px flex-1 bg-rule" />
                        <span className="label-caps">{dayLabel(item.at)}</span>
                        <span className="h-px flex-1 bg-rule" />
                      </li>
                    ) : null}
                    {item.kind === 'message' ? <MessageBubble message={item.message} /> : <NoteItem note={item.note} />}
                  </Fragment>
                );
              })}
            </ol>
            {typingLabel ? <p className="mt-3 text-sm italic text-ink-muted" role="status">{typingLabel}</p> : null}
          </>
        )}
      </div>
      {!atBottom ? (
        <Button size="sm" onClick={toLatest} className="absolute bottom-3 right-4 shadow-pop" aria-label="Scroll to latest message">
          <ArrowDown />
          {unseen > 0 ? `${unseen} new` : 'Latest'}
        </Button>
      ) : null}
    </div>
  );
}
