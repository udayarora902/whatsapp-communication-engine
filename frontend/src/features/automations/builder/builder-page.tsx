'use client';

import { ErrorState, Skeleton } from '@/components/ui/states';
import { useAuth } from '@/lib/auth/auth-context';
import { useWorkflow } from '../api';
import { NO_ACCESS } from '../list/automations-page';
import { AutomationBuilder } from './builder';

export function BuilderPage({ id }: { id: string }) {
  const { can } = useAuth();
  const allowed = can('automations:read');
  const workflow = useWorkflow(id);
  if (!allowed) return <ErrorState error={NO_ACCESS} />;
  if (workflow.isPending) {
    return (
      <div className="grid h-full grid-rows-[auto_1fr] gap-0" role="status" aria-label="Loading automation">
        <div className="flex items-center gap-3 border-b border-rule px-4 py-3">
          <Skeleton className="h-6 w-64" />
          <Skeleton className="ml-auto h-8 w-72" />
        </div>
        <div className="grid grid-cols-[14rem_1fr]">
          <div className="grid content-start gap-2 border-r border-rule p-3">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
          <div className="flex items-center gap-16 p-16">
            <Skeleton className="h-20 w-52" />
            <Skeleton className="h-20 w-52" />
          </div>
        </div>
      </div>
    );
  }
  if (workflow.isError) return <ErrorState error={workflow.error} onRetry={() => void workflow.refetch()} />;
  // Keyed so a duplicate or a different automation starts from its own saved copy.
  return <AutomationBuilder key={workflow.data.id} workflow={workflow.data} />;
}
