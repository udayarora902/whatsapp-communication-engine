'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth/auth-context';
import { ApiError } from '@/lib/api/client';
import { addNote, inboxKeys, sendReply, type ReplyBody } from './api';
import { removeMessage, upsertMessage, type ThreadData } from './cache';
import type { Message, Note } from './types';

export function isWindowClosed(error: unknown): boolean {
  return error instanceof ApiError && (error.code === 'SERVICE_WINDOW_CLOSED' || error.code === 'REENGAGEMENT_REQUIRED');
}

function pendingBubble(conversationId: string, body: ReplyBody, id: string, userId: string | null): Message {
  const type = body.type === 'TEMPLATE' ? 'TEMPLATE' : body.type;
  return {
    id,
    conversationId,
    direction: 'OUTBOUND',
    type,
    status: 'PENDING',
    body: body.text ?? body.media?.caption ?? null,
    mediaMimeType: null,
    senderUserId: userId,
    senderType: 'USER',
    errorCode: null,
    createdAt: new Date().toISOString(),
    sentAt: null,
    deliveredAt: null,
    readAt: null,
    failedAt: null,
    payload: body.template ? { template: body.template } : body.media ? { media: body.media } : null,
    mediaUrl: null,
  };
}

// Sends a reply with an optimistic bubble. The idempotency key doubles as the bubble id, so a
// retried request cannot create a second message and the bubble is replaced, not duplicated.
export function useSendReply(conversationId: string) {
  const queryClient = useQueryClient();
  const { me } = useAuth();
  const key = inboxKeys.messages(conversationId);
  return useMutation({
    mutationFn: (body: ReplyBody) => sendReply(conversationId, body),
    onMutate: async (body) => {
      await queryClient.cancelQueries({ queryKey: key });
      const tempId = `pending-${body.idempotencyKey}`;
      queryClient.setQueryData<ThreadData>(key, (d) => upsertMessage(d, pendingBubble(conversationId, body, tempId, me?.id ?? null)));
      return { tempId };
    },
    onSuccess: (message, _body, ctx) => {
      queryClient.setQueryData<ThreadData>(key, (d) => upsertMessage(d, { ...message, payload: message.payload ?? null }, ctx?.tempId));
      // Replying claims an unowned conversation and clears unread on the server.
      void queryClient.invalidateQueries({ queryKey: inboxKeys.detail(conversationId) });
    },
    onError: (_error, _body, ctx) => {
      if (ctx) queryClient.setQueryData<ThreadData>(key, (d) => removeMessage(d, ctx.tempId));
    },
  });
}

export function useAddNote(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: string) => addNote(conversationId, body),
    onSuccess: (note) => {
      queryClient.setQueryData<Note[]>(inboxKeys.notes(conversationId), (prev) => [note, ...(prev ?? []).filter((n) => n.id !== note.id)]);
    },
  });
}
