'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ErrorState } from '@/components/ui/states';
import { useAuth } from '@/lib/auth/auth-context';
import { NO_ACCESS } from '@/features/automations/list/automations-page';
import { AgentForm } from './agent-form';

export function NewAgentPage() {
  const { can } = useAuth();
  const router = useRouter();
  if (!can('ai_agents:write')) return <ErrorState error={NO_ACCESS} />;
  return (
    <div className="mx-auto grid max-w-5xl gap-4 px-4 pb-6 pt-6 sm:px-6">
      <header className="grid gap-1">
        <Link href="/ai-agents" className="text-sm text-spot underline-offset-4 hover:underline">
          AI agents
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">New agent</h1>
        <p className="text-sm text-ink-soft">It starts as a draft. Add tools and try it in the playground, then activate it.</p>
      </header>
      <AgentForm onSaved={(agent) => router.push(`/ai-agents/${agent.id}`)} />
    </div>
  );
}
