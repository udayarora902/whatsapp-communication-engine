'use client';

import { useQuery } from '@tanstack/react-query';
import { WifiOff } from 'lucide-react';
import { useParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { ErrorState } from '@/components/ui/states';
import { ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/utils';
import { fetchConversation, inboxKeys } from './api';
import { ConversationList } from './conversation-list';
import { ListFilters } from './list-filters';
import { ProfilePanel } from './profile-panel';
import { ThreadPane } from './thread-pane';
import { FILTER_KEYS, useInboxFilters } from './use-inbox-filters';
import { useInboxSocket, type ConnectionState } from './use-inbox-socket';
import { useOnline } from './use-slow';

function ConnectionNote({ state, online }: { state: ConnectionState; online: boolean }) {
  if (!online) {
    return (
      <p role="status" className="flex items-center gap-2 border-b border-warning bg-warning-tint px-3 py-1.5 text-sm text-ink">
        <WifiOff className="size-4 shrink-0" aria-hidden /> You are offline. Replies will not send until the connection returns.
      </p>
    );
  }
  if (state === 'disconnected') {
    return (
      <p role="status" className="px-3 py-1 text-2xs text-ink-muted">
        Live updates paused. Reconnecting.
      </p>
    );
  }
  return null;
}

// Three columns on desktop (list, thread, profile). Narrower screens show one or two panes and
// move between them with links, so the browser back button retraces the steps.
export function InboxWorkspace() {
  const { can } = useAuth();
  const params = useParams<{ id?: string }>();
  const selectedId = typeof params.id === 'string' ? params.id : null;
  const { filters, set, params: search, active, clear } = useInboxFilters();
  const socket = useInboxSocket();
  const online = useOnline();
  const view = search.get('view') === 'profile' ? 'profile' : 'thread';

  const keep = useMemo(() => {
    const p = new URLSearchParams();
    for (const key of FILTER_KEYS) {
      const value = search.get(key);
      if (value) p.set(key, value);
    }
    return p.toString();
  }, [search]);
  const hrefFor = useCallback((id: string) => `/inbox/${id}${keep ? `?${keep}` : ''}`, [keep]);
  const listHref = `/inbox${keep ? `?${keep}` : ''}`;
  const profileHref = selectedId ? `/inbox/${selectedId}?${keep ? `${keep}&` : ''}view=profile` : listHref;

  const detail = useQuery({
    queryKey: inboxKeys.detail(selectedId ?? 'none'),
    queryFn: () => fetchConversation(selectedId as string),
    enabled: Boolean(selectedId) && can('inbox:read'),
  });

  if (!can('inbox:read')) {
    return <ErrorState error={new ApiError(403, 'FORBIDDEN', 'Forbidden')} />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ConnectionNote state={socket.state} online={online} />
      <div className="flex min-h-0 flex-1">
        <div className={cn('min-h-0 w-full flex-col border-rule md:flex md:w-80 md:shrink-0 md:border-r lg:w-[22rem]', selectedId ? 'hidden' : 'flex')}>
          <div className="flex items-baseline justify-between gap-2 px-3 pt-3">
            <h1 className="run-in text-2xl tracking-tight">Inbox</h1>
            {socket.state === 'connected' ? (
              <span className="flex items-center gap-1.5 text-2xs text-ink-muted" title="Live updates on">
                <span className="size-1.5 rounded-full bg-success" aria-hidden /> Live
              </span>
            ) : null}
          </div>
          <ListFilters filters={filters} set={set} onClear={clear} active={active} />
          <div className="min-h-0 flex-1 overflow-y-auto">
            <ConversationList
              filters={filters}
              filtersActive={active}
              onClearFilters={clear}
              selectedId={selectedId}
              hrefFor={hrefFor}
              typing={socket.typing}
            />
          </div>
        </div>
        <div className={cn('min-h-0 min-w-0 flex-1 flex-col bg-paper', !selectedId ? 'hidden md:flex' : view === 'profile' ? 'hidden xl:flex' : 'flex')}>
          {selectedId ? (
            <ThreadPane
              key={selectedId}
              id={selectedId}
              detail={detail}
              listHref={listHref}
              profileHref={profileHref}
              typing={Boolean(socket.typing[selectedId])}
              live={socket.state === 'connected'}
              emitTyping={socket.emitTyping}
            />
          ) : (
            <div className="m-auto grid max-w-sm gap-1 px-6 text-center">
              <h2 className="run-in text-lg">Pick a conversation</h2>
              <p className="text-sm text-ink-soft">Choose one from the list, or press J and K to move through it and Enter to open.</p>
            </div>
          )}
        </div>
        {selectedId ? (
          <aside
            aria-label="Customer profile"
            className={cn('min-h-0 w-full overflow-y-auto border-rule bg-sheet xl:block xl:w-80 xl:shrink-0 xl:border-l', view === 'profile' ? 'block md:w-auto md:flex-1 xl:flex-none' : 'hidden')}
          >
            <ProfilePanel
              conversation={detail.data}
              loading={detail.isPending}
              error={detail.error}
              onRetry={() => void detail.refetch()}
              backHref={hrefFor(selectedId)}
            />
          </aside>
        ) : null}
      </div>
    </div>
  );
}
