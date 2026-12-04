import { Suspense } from 'react';
import { SkeletonRows } from '@/components/ui/states';
import { AgentsPage } from '@/features/ai-agents/list/agents-page';

export const metadata = { title: 'AI agents' };

export default function Page() {
  return (
    <Suspense fallback={<SkeletonRows rows={6} />}>
      <AgentsPage />
    </Suspense>
  );
}
