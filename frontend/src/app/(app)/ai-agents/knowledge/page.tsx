import { Suspense } from 'react';
import { SkeletonRows } from '@/components/ui/states';
import { KnowledgePage } from '@/features/ai-agents/knowledge/knowledge-page';

export const metadata = { title: 'Knowledge' };

export default function Page() {
  return (
    <Suspense fallback={<SkeletonRows rows={6} />}>
      <KnowledgePage />
    </Suspense>
  );
}
