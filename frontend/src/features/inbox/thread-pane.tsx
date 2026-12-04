'use client';

import { useInfiniteQuery, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { ArrowLeft, Bot, PanelRight } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { useAuth } from '@/lib/auth/auth-context';
import { formatDateTime } from '@/lib/utils';
import { fetchMessages, fetchNotes, inboxKeys, markRead } from './api';
import { patchConversation, type ListData } from './cache';
import { Composer } from './composer';
import { ConversationActions } from './conversation-actions';
import { contactName, isBreached } from './format';
import { ThreadTimeline } from './thread-timeline';
import type { ConversationDetail } from './types';

interface Props {
  id: string;
  detail: UseQueryResult<ConversationDetail>;
  listHref: string;
  profileHref: string;
  typing: boolean;
  live: boolean;
  emitTyping: (id: string, typing: boolean) => void;
}

export function ThreadPane({ id, detail, listHref, profileHref, typing, live, emitTyping }: Props) {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const heading = useRef<HTMLHeadingElement>(null);
  const messages = useInfiniteQuery({
    queryKey: inboxKeys.messages(id),
    queryFn: ({ pageParam }) => fetchMessages(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : undefined),
  });
  const notes = useQuery({ queryKey: inboxKeys.notes(id), queryFn: () => fetchNotes(id), enabled: can('inbox:write') });

  // Opening a conversation reads it: the badge clears at once and the server is told once.
  const unread = detail.data?.unreadCount ?? 0;
  const canWrite = can('inbox:write');
  useEffect(() => {
    if (unread === 0 || !canWrite) return;
    for (const q of queryClient.getQueryCache().findAll({ queryKey: inboxKeys.lists() })) {
      queryClient.setQueryData<ListData>(q.queryKey, (d) => patchConversation(d, id, { unreadCount: 0 }));
    }
    markRead(id).catch(() => undefined);
  }, [id, unread, canWrite, queryClient]);

  // On narrow screens the thread replaces the list, so focus follows to its heading.
  const loaded = Boolean(detail.data);
  useEffect(() => {
    if (loaded && window.matchMedia('(max-width: 767px)').matches) heading.current?.focus();
  }, [id, loaded]);

  const c = detail.data;
  return (
    <section aria-labelledby="thread-title" className="flex h-full min-h-0 flex-col">
      <header className="grid grid-cols-[minmax(0,1fr)] gap-2 border-b border-rule bg-sheet px-3 py-2.5 sm:px-4">
        <div className="flex items-center gap-2">
          <Link href={listHref} scroll={false} className={buttonVariants({ variant: 'ghost', size: 'icon', className: 'md:hidden' })} aria-label="Back to conversations">
            <ArrowLeft />
          </Link>
          <div className="min-w-0 flex-1">
            {c ? (
              <>
                <h2 id="thread-title" ref={heading} tabIndex={-1} className="run-in truncate text-lg leading-tight outline-none">
                  {contactName(c.contact)}
                </h2>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs tabular-nums text-ink-muted">
                  <span>{c.contact.phoneE164}</span>
                  <StatusBadge status={c.status} />
                  {c.priority === 'URGENT' || c.priority === 'HIGH' ? <Badge tone={c.priority === 'URGENT' ? 'critical' : 'warning'}>{c.priority.toLowerCase()}</Badge> : null}
                  {isBreached(c) ? <Badge tone="critical">reply overdue</Badge> : null}
                  {c.aiHandling ? <Badge tone="spot"><Bot className="size-3" aria-hidden /> AI handling</Badge> : null}
                  {c.status === 'SNOOZED' && c.snoozedUntil ? <span>until {formatDateTime(c.snoozedUntil)}</span> : null}
                </p>
              </>
            ) : (
              <Skeleton className="h-5 w-40" />
            )}
          </div>
          <Link href={profileHref} scroll={false} className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'xl:hidden' })} aria-label="Customer profile">
            <PanelRight />
            <span className="hidden sm:inline">Profile</span>
          </Link>
        </div>
        {c ? <ConversationActions conversation={c} live={live} /> : null}
      </header>
      {detail.isError ? (
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <>
          <ThreadTimeline conversationId={id} messages={messages} notes={notes.data ?? []} typingLabel={typing ? 'Another agent is typing' : null} />
          {c ? <Composer key={id} conversation={c} emitTyping={emitTyping} /> : null}
        </>
      )}
    </section>
  );
}
