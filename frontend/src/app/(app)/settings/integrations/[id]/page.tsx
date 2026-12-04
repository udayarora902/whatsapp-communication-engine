'use client';

import { useParams } from 'next/navigation';
import { IntegrationDetail } from '@/features/channels/integrations/integration-detail';

export default function IntegrationDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <IntegrationDetail id={id} />;
}
