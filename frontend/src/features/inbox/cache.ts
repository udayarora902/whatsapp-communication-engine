import type { InfiniteData } from '@tanstack/react-query';
import type { Conversation, CursorPage, Message } from './types';

export type ListData = InfiniteData<CursorPage<Conversation>, string | null>;
export type ThreadData = InfiniteData<CursorPage<Message>, string | null>;

// Server order: newest activity first, ties broken by id descending.
function before(a: Conversation, b: Conversation): boolean {
  const ta = a.lastMessageAt ? Date.parse(a.lastMessageAt) : -Infinity;
  const tb = b.lastMessageAt ? Date.parse(b.lastMessageAt) : -Infinity;
  return ta !== tb ? ta > tb : a.id > b.id;
}

// Rebuilds pages with their original sizes so cursors stay attached to the same tail rows; the
// last page absorbs any growth or shrink.
function resplit(data: ListData, flat: Conversation[]): ListData {
  let offset = 0;
  const pages = data.pages.map((page, i) => {
    const isLast = i === data.pages.length - 1;
    const items = isLast ? flat.slice(offset) : flat.slice(offset, offset + page.items.length);
    offset += items.length;
    return { ...page, items };
  });
  return { ...data, pages };
}

// Applies a live conversation update to one cached list. A row whose sort key did not change
// stays exactly where it is (no reflow); it only moves when its position truly changes, and it
// leaves the list when it stops matching the filter.
export function upsertConversation(data: ListData | undefined, next: Conversation, belongs: boolean): ListData | undefined {
  if (!data) return data;
  const flat = data.pages.flatMap((p) => p.items);
  const index = flat.findIndex((c) => c.id === next.id);
  if (index === -1 && !belongs) return data;
  if (index !== -1) {
    if (!belongs) return resplit(data, flat.filter((c) => c.id !== next.id));
    const prevRow = flat[index - 1];
    const nextRow = flat[index + 1];
    const merged = { ...flat[index], ...next };
    const samePlace = (!prevRow || before(prevRow, merged)) && (!nextRow || before(merged, nextRow));
    if (samePlace) {
      const copy = flat.slice();
      copy[index] = merged;
      return resplit(data, copy);
    }
    flat.splice(index, 1);
    return insertSorted(data, flat, merged);
  }
  return insertSorted(data, flat, next);
}

function insertSorted(data: ListData, flat: Conversation[], item: Conversation): ListData {
  const at = flat.findIndex((c) => before(item, c));
  const hasMore = data.pages[data.pages.length - 1]?.hasMore ?? false;
  // Rows that sort after the loaded window arrive with the next page instead.
  if (at === -1 && hasMore) return resplit(data, flat);
  const copy = flat.slice();
  copy.splice(at === -1 ? copy.length : at, 0, item);
  return resplit(data, copy);
}

export function patchConversation(data: ListData | undefined, id: string, patch: Partial<Conversation>): ListData | undefined {
  if (!data) return data;
  return {
    ...data,
    pages: data.pages.map((p) => ({ ...p, items: p.items.map((c) => (c.id === id ? { ...c, ...patch } : c)) })),
  };
}

const STATUS_RANK: Record<string, number> = {
  PENDING: 0, QUEUED: 1, SENDING: 2, ACCEPTED: 3, SENT: 4, DELIVERED: 5, READ: 6, FAILED: 7, RECEIVED: 7,
};

// Status events can arrive out of order (read before delivered); a lower status never overwrites
// a higher one, except that FAILED always wins.
function mergeMessage(prev: Message, next: Partial<Message>): Message {
  const keepStatus = next.status && (STATUS_RANK[next.status] ?? 0) < (STATUS_RANK[prev.status] ?? 0);
  return {
    ...prev,
    ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined)),
    status: keepStatus ? prev.status : (next.status ?? prev.status),
    payload: next.payload ?? prev.payload,
    mediaUrl: next.mediaUrl ?? prev.mediaUrl,
  };
}

export function upsertMessage(data: ThreadData | undefined, message: Message, replaceId?: string): ThreadData | undefined {
  if (!data) return data;
  let found = false;
  const pages = data.pages.map((p) => ({
    ...p,
    items: p.items
      .filter((m) => m.id !== replaceId || m.id === message.id)
      .map((m) => {
        if (m.id !== message.id) return m;
        found = true;
        return mergeMessage(m, message);
      }),
  }));
  const first = pages[0];
  if (!found && first) pages[0] = { ...first, items: [message, ...first.items] };
  return { ...data, pages };
}

export function patchMessage(data: ThreadData | undefined, id: string, patch: Partial<Message>): ThreadData | undefined {
  if (!data) return data;
  return {
    ...data,
    pages: data.pages.map((p) => ({ ...p, items: p.items.map((m) => (m.id === id ? mergeMessage(m, patch) : m)) })),
  };
}

export function removeMessage(data: ThreadData | undefined, id: string): ThreadData | undefined {
  if (!data) return data;
  return { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.filter((m) => m.id !== id) })) };
}
