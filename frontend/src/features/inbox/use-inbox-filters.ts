'use client';

import { useMemo } from 'react';
import { useUrlState } from '@/hooks/use-url-state';
import type { InboxFilters } from './api';
import type { Conversation } from './types';

export const FILTER_KEYS = ['status', 'assignee', 'team', 'channel', 'label', 'priority', 'unread', 'ai', 'q'] as const;

// Filters live in the URL so a filtered inbox survives reloads and can be shared as a link.
export function useInboxFilters() {
  const url = useUrlState();
  const { get } = url;
  const filters = useMemo<InboxFilters>(
    () => ({
      status: get('status', 'OPEN'),
      assignee: get('assignee', 'any'),
      team: get('team'),
      channel: get('channel'),
      label: get('label'),
      priority: get('priority'),
      unread: get('unread') === '1',
      ai: get('ai'),
      q: get('q'),
    }),
    [get],
  );
  const active =
    filters.status !== 'OPEN' ||
    filters.assignee !== 'any' ||
    Boolean(filters.team || filters.channel || filters.label || filters.priority || filters.unread || filters.ai || filters.q);
  const clear = () => url.set(Object.fromEntries(FILTER_KEYS.map((k) => [k, null])));
  return { filters, set: url.set, params: url.params, active, clear };
}

function contactMatches(c: Conversation, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const contact = c.contact;
  return [contact?.fullName, contact?.phoneE164, contact?.email].some((v) => v?.toLowerCase().includes(needle));
}

// Mirrors the server filter so a live update can decide whether a row belongs in a cached list
// without refetching it. When unsure (search on fields the client lacks) it keeps the row.
export function matchesFilters(c: Conversation, f: InboxFilters, meId: string | undefined): boolean {
  if (f.status && f.status !== 'ALL' && c.status !== f.status) return false;
  if (f.assignee === 'me' && c.assigneeId !== meId) return false;
  if (f.assignee === 'unassigned' && c.assigneeId !== null) return false;
  if (f.team && c.teamId !== f.team) return false;
  if (f.channel && c.channelId !== f.channel) return false;
  if (f.label && !c.labels.some((l) => l.id === f.label)) return false;
  if (f.priority && c.priority !== f.priority) return false;
  if (f.unread && c.unreadCount === 0) return false;
  if (f.ai === 'yes' && !c.aiHandling) return false;
  if (f.ai === 'no' && c.aiHandling) return false;
  return contactMatches(c, f.q);
}
