import { ExecutionDetailView } from '@/features/automations/executions/execution-detail';

export const metadata = { title: 'Automation run' };

export default async function Page({ params }: { params: Promise<{ executionId: string }> }) {
  const { executionId } = await params;
  return <ExecutionDetailView id={executionId} />;
}
