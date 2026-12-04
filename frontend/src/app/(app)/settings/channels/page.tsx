'use client';

import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { ChannelList } from '@/features/channels/channel-list';
import { useAuth } from '@/lib/auth/auth-context';

export default function ChannelsPage() {
  const { can } = useAuth();
  return (
    <div className="grid gap-4 pb-10">
      <PageHeader
        title="Channels"
        description="WhatsApp numbers connected to this workspace, their health and quality rating."
        actions={
          can('channels:manage') ? (
            <Link href="/settings/channels/connect" className={buttonVariants({ variant: 'primary' })}>
              Connect WhatsApp
            </Link>
          ) : null
        }
      />
      <div className="px-6">
        <ChannelList />
      </div>
    </div>
  );
}
