'use client';

import { useParams } from 'next/navigation';
import { FlowDetail } from '@/features/channels/flows/flow-detail';

export default function FlowDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <FlowDetail id={id} />;
}
