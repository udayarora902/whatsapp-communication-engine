import type { Metadata } from 'next';
import { Suspense, type ReactNode } from 'react';
import { InboxWorkspace } from '@/features/inbox/inbox-workspace';

export const metadata: Metadata = { title: 'Inbox' };

// The workspace lives in the layout so the list, its scroll position and the socket survive
// moving between conversations; the pages only change the selected id in the URL.
export default function InboxLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Suspense>
        <InboxWorkspace />
      </Suspense>
      {children}
    </>
  );
}
