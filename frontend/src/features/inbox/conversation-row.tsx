'use client';

import { Bot } from 'lucide-react';
import Link from 'next/link';
import { forwardRef, type KeyboardEvent } from 'react';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { cn } from '@/lib/utils';
import { contactName, initials, isBreached, listTime, messagePreview } from './format';
import type { Conversation } from './types';

interface RowProps {
  conversation: Conversation;
  href: string;
  selected: boolean;
  focusable: boolean;
  typing: boolean;
  onFocus: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLAnchorElement>) => void;
}

// A run-in listing: the condensed bold name runs straight into the last message, and the meta
// column on the right uses tabular figures so times and counts line up down the page.
const RowLink = forwardRef<HTMLAnchorElement, RowProps & { boxed?: boolean }>(function RowLink(
  { conversation: c, href, selected, focusable, typing, onFocus, onKeyDown, boxed },
  ref,
) {
  const name = contactName(c.contact);
  const unread = c.unreadCount > 0;
  return (
    <Link
      ref={ref}
      href={href}
      scroll={false}
      tabIndex={focusable ? 0 : -1}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      aria-current={selected ? 'true' : undefined}
      data-conversation-id={c.id}
      className={cn(
        'relative flex gap-3 px-3 py-2.5 outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-spot',
        !boxed && 'border-b border-rule hover:bg-paper',
        selected && !boxed && 'bg-spot-tint/70 hover:bg-spot-tint/70',
        selected && 'before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-spot',
        boxed && 'px-0 py-0.5',
      )}
    >
      <p className={cn('min-w-0 flex-1 text-sm leading-snug [overflow-wrap:anywhere] line-clamp-2', unread ? 'text-ink' : 'text-ink-soft')}>
        <span className="run-in mr-1.5 text-[0.9375rem] text-ink">
          {name}
        </span>
        {typing ? <span className="italic text-spot">typing</span> : <span>{messagePreview(c.lastMessage)}</span>}
      </p>
      <span className="grid shrink-0 content-start justify-items-end gap-1 text-2xs tabular-nums text-ink-muted">
        <time dateTime={c.lastMessageAt ?? undefined}>{listTime(c.lastMessageAt)}</time>
        <span className="flex items-center gap-1">
          {c.aiHandling ? <Bot className="size-3.5 text-ink-muted" aria-label="Handled by AI" /> : null}
          {c.assignee ? (
            <abbr title={`Assigned to ${c.assignee.fullName}`} className="run-in rounded-sm bg-paper-sunk px-1 leading-4 text-ink-soft no-underline">
              {initials(c.assignee.fullName)}
            </abbr>
          ) : null}
          {unread ? (
            <span className="min-w-4 rounded-full bg-spot px-1 text-center font-semibold leading-4 text-spot-ink" aria-label={`${c.unreadCount} unread`}>
              {c.unreadCount > 99 ? '99+' : c.unreadCount}
            </span>
          ) : null}
        </span>
      </span>
    </Link>
  );
});

export const ConversationRow = forwardRef<HTMLAnchorElement, RowProps>(function ConversationRow(props, ref) {
  return (
    <li>
      <RowLink ref={ref} {...props} />
    </li>
  );
});

// Breached or urgent conversations take the boxed listing, the only box on the screen.
export const BoxedConversationRow = forwardRef<HTMLAnchorElement, RowProps>(function BoxedConversationRow(props, ref) {
  const c = props.conversation;
  const heading = isBreached(c) ? 'Reply overdue' : 'Urgent';
  return (
    <li className="px-2 pt-2">
      <BoxedListing heading={heading} className={cn('px-2.5 py-1.5', props.selected && 'outline outline-2 outline-offset-1 outline-spot')}>
        <RowLink ref={ref} {...props} boxed />
      </BoxedListing>
    </li>
  );
});
