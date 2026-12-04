'use client';

import { useParams } from 'next/navigation';
import { ChannelDetail } from '@/features/channels/channel-detail';

export default function ChannelDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <ChannelDetail id={id} />;
}
