'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_URL } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { getAccessToken, refreshAccessToken } from '@/lib/auth/token-store';
import { inboxKeys, type InboxFilters } from './api';
import { patchConversation, patchMessage, upsertConversation, upsertMessage, type ListData, type ThreadData } from './cache';
import { matchesFilters } from './use-inbox-filters';
import type { Conversation, ConversationDetail, Message } from './types';

export type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'forbidden';

type StatusEvent = Pick<Message, 'id' | 'conversationId' | 'status' | 'errorCode' | 'errorMessage' | 'sentAt' | 'deliveredAt' | 'readAt' | 'failedAt'>;
interface TypingEvent {
  conversationId: string;
  userId: string;
  typing: boolean;
}

const TYPING_TTL_MS = 6_000;

// One socket per mounted inbox. Events patch the TanStack caches in place; nothing refetches the
// whole list except a reconnect, which may have missed events while offline.
export function useInboxSocket() {
  const queryClient = useQueryClient();
  const { organization, me } = useAuth();
  const orgId = organization?.id;
  const meId = me?.id;
  const [state, setState] = useState<ConnectionState>('connecting');
  const [typing, setTyping] = useState<Record<string, number>>({});
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    if (!orgId) return;
    let disposed = false;
    let retryTimer: number | undefined;
    let attempts = 0;
    let wasConnected = false;
    // auth as a function runs on every (re)connect, so each handshake carries a fresh token.
    const socket = io(`${API_URL}/inbox`, {
      auth: (cb) => {
        void getAccessToken().then((token) => cb({ token, organizationId: orgId }));
      },
    });
    socketRef.current = socket;

    const onConversation = (raw: Conversation & { reason?: string | null }) => {
      const { reason: _reason, ...conv } = raw;
      void _reason;
      for (const query of queryClient.getQueryCache().findAll({ queryKey: inboxKeys.lists() })) {
        const filters = query.queryKey[2] as InboxFilters;
        queryClient.setQueryData<ListData>(query.queryKey, (data) => upsertConversation(data, conv, matchesFilters(conv, filters, meId)));
      }
      queryClient.setQueryData<ConversationDetail>(inboxKeys.detail(conv.id), (d) => {
        if (!d) return d;
        const { contact: _c, lastMessage: _l, ...rest } = conv;
        void _c;
        void _l;
        return { ...d, ...rest };
      });
    };
    const onMessage = (message: Message) => {
      const key = inboxKeys.messages(message.conversationId);
      if (!queryClient.getQueryData(key)) return;
      // Media urls are signed per request and are not in the socket payload, so a media message
      // refetches just this thread to pick up its link.
      if (message.mediaMimeType) void queryClient.invalidateQueries({ queryKey: key });
      else queryClient.setQueryData<ThreadData>(key, (d) => upsertMessage(d, message));
    };
    const onStatus = (event: StatusEvent) => {
      queryClient.setQueryData<ThreadData>(inboxKeys.messages(event.conversationId), (d) => patchMessage(d, event.id, event));
      for (const query of queryClient.getQueryCache().findAll({ queryKey: inboxKeys.lists() })) {
        queryClient.setQueryData<ListData>(query.queryKey, (data) => {
          const row = data?.pages.flatMap((p) => p.items).find((c) => c.id === event.conversationId);
          if (!row?.lastMessage || row.lastMessage.id !== event.id) return data;
          return patchConversation(data, row.id, { lastMessage: { ...row.lastMessage, ...event } });
        });
      }
    };
    const onTyping = (event: TypingEvent) => {
      if (event.userId === meId) return;
      setTyping((prev) => {
        const next = { ...prev };
        if (event.typing) next[event.conversationId] = Date.now() + TYPING_TTL_MS;
        else delete next[event.conversationId];
        return next;
      });
    };

    socket.on('connect', () => {
      attempts = 0;
      setState('connected');
      if (wasConnected) void queryClient.invalidateQueries({ queryKey: inboxKeys.all });
      wasConnected = true;
    });
    socket.on('disconnect', (reason) => {
      if (disposed) return;
      setState('disconnected');
      // A server side disconnect is not retried by socket.io itself.
      if (reason === 'io server disconnect') socket.connect();
    });
    socket.on('connect_error', (error) => {
      if (disposed) return;
      if (error.message === 'FORBIDDEN') {
        setState('forbidden');
        return;
      }
      setState('disconnected');
      // Middleware rejections are not retried automatically; refresh the token and back off.
      attempts += 1;
      const delay = Math.min(30_000, 1_000 * 2 ** Math.min(attempts, 5));
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(() => {
        const refresh = error.message === 'UNAUTHORIZED' ? refreshAccessToken() : Promise.resolve(null);
        void refresh.then(() => {
          if (!disposed && !socket.connected) socket.connect();
        });
      }, delay);
    });
    socket.on('conversation.updated', onConversation);
    socket.on('message.created', onMessage);
    socket.on('message.status', onStatus);
    socket.on('typing', onTyping);

    return () => {
      disposed = true;
      window.clearTimeout(retryTimer);
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [orgId, meId, queryClient]);

  // Expire typing markers whose stop event never arrived (closed tab, dropped connection).
  useEffect(() => {
    if (Object.keys(typing).length === 0) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setTyping((prev) => {
        const live = Object.entries(prev).filter(([, until]) => until > now);
        return live.length === Object.keys(prev).length ? prev : Object.fromEntries(live);
      });
    }, 1_000);
    return () => window.clearInterval(id);
  }, [typing]);

  const emitTyping = useCallback((conversationId: string, isTyping: boolean) => {
    socketRef.current?.emit(isTyping ? 'typing.start' : 'typing.stop', { conversationId });
  }, []);

  return { state, typing, emitTyping };
}
