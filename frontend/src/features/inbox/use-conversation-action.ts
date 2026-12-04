'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, describeError } from '@/lib/api/client';
import { inboxKeys } from './api';

// Runs one conversation action. A 409 means someone else changed the conversation since it was
// loaded: the latest state is fetched and the agent is told, instead of silently overwriting.
export function useConversationAction(conversationId: string, live: boolean) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ run }: { run: () => Promise<unknown>; done?: string }) => run(),
    onSuccess: (_data, { done }) => {
      if (done) toast.success(done);
      void queryClient.invalidateQueries({ queryKey: inboxKeys.detail(conversationId) });
      // With the socket up, conversation.updated patches every list in place; without it, refetch.
      if (!live) void queryClient.invalidateQueries({ queryKey: inboxKeys.lists() });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: inboxKeys.detail(conversationId) });
        void queryClient.invalidateQueries({ queryKey: inboxKeys.lists() });
        toast.error('Someone else just changed this conversation. It now shows their change; check it and try again.');
        return;
      }
      toast.error(describeError(error));
    },
  });
}
