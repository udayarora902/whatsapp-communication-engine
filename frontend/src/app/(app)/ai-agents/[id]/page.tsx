import { AgentPage } from '@/features/ai-agents/detail/agent-page';

export const metadata = { title: 'AI agent' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AgentPage id={id} />;
}
