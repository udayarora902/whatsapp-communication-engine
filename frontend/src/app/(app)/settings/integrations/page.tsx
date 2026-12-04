'use client';

import { PageHeader } from '@/components/ui/page-header';
import { IntegrationList } from '@/features/channels/integrations/integration-list';

export default function IntegrationsPage() {
  return (
    <div className="grid gap-6 pb-10">
      <PageHeader title="Integrations" description="Stores, payment gateways and tools that send events to WhatsApp Communication Engine or receive data from it." />
      <IntegrationList />
    </div>
  );
}
