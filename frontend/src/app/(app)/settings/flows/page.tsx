'use client';

import { PageHeader } from '@/components/ui/page-header';
import { FlowList } from '@/features/channels/flows/flow-list';

export default function FlowsPage() {
  return (
    <div className="grid gap-2 pb-10">
      <PageHeader title="WhatsApp flows" description="In chat forms for sign ups, bookings and surveys. Draft here, sync to Meta, then publish." />
      <FlowList />
    </div>
  );
}
