'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import type {
  Agent,
  AgentMetrics,
  AgentTool,
  AgentWithTools,
  AiRun,
  AiRunDetail,
  FeedbackSummary,
  KnowledgeSource,
  Paginated,
  PlaygroundResult,
  RetrievedChunk,
  ToolCatalogEntry,
} from './types';

export const agentKeys = {
  list: (page: number) => ['ai-agents', 'list', { page }] as const,
  detail: (id: string) => ['ai-agents', 'detail', id] as const,
  catalog: ['ai-agents', 'catalog'] as const,
  runs: (id: string, page: number) => ['ai-agents', 'runs', id, page] as const,
  run: (id: string, runId: string) => ['ai-agents', 'run', id, runId] as const,
  metrics: (id: string) => ['ai-agents', 'metrics', id] as const,
  feedback: (id: string) => ['ai-agents', 'feedback', id] as const,
  sources: (p: object) => ['knowledge', 'sources', p] as const,
};

export function useAgents(page: number, enabled = true) {
  return useQuery({
    queryKey: agentKeys.list(page),
    queryFn: () => apiFetch<Paginated<Agent>>(`/ai-agents?page=${page}&pageSize=25`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useAgent(id: string) {
  return useQuery({ queryKey: agentKeys.detail(id), queryFn: () => apiFetch<AgentWithTools>(`/ai-agents/${id}`), refetchOnWindowFocus: false });
}

export function useToolCatalog() {
  return useQuery({ queryKey: agentKeys.catalog, queryFn: () => apiFetch<ToolCatalogEntry[]>('/ai-agents/tool-catalog'), staleTime: 10 * 60_000 });
}

export function useAgentRuns(id: string, page: number) {
  return useQuery({
    queryKey: agentKeys.runs(id, page),
    queryFn: () => apiFetch<Paginated<AiRun>>(`/ai-agents/${id}/runs?page=${page}&pageSize=20`),
    placeholderData: keepPreviousData,
  });
}

export function useAgentRun(id: string, runId: string | null) {
  return useQuery({
    queryKey: agentKeys.run(id, runId ?? ''),
    queryFn: () => apiFetch<AiRunDetail>(`/ai-agents/${id}/runs/${runId}`),
    enabled: !!runId,
  });
}

export function useAgentMetrics(id: string) {
  return useQuery({ queryKey: agentKeys.metrics(id), queryFn: () => apiFetch<AgentMetrics>(`/ai-agents/${id}/metrics`) });
}

export function useFeedbackSummary(id: string) {
  return useQuery({ queryKey: agentKeys.feedback(id), queryFn: () => apiFetch<FeedbackSummary>(`/ai-agents/${id}/feedback`) });
}

export function useSaveAgent(id?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      id ? apiFetch<Agent>(`/ai-agents/${id}`, { method: 'PATCH', json: body }) : apiFetch<Agent>('/ai-agents', { method: 'POST', json: body }),
    onSuccess: (agent) => {
      void qc.invalidateQueries({ queryKey: ['ai-agents', 'list'] });
      void qc.invalidateQueries({ queryKey: agentKeys.detail(agent.id) });
    },
  });
}

export function useAgentStatus(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (action: 'activate' | 'pause') => apiFetch<Agent>(`/ai-agents/${id}/${action}`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['ai-agents', 'list'] });
      void qc.invalidateQueries({ queryKey: agentKeys.detail(id) });
    },
  });
}

export function useDeleteAgent(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<void>(`/ai-agents/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['ai-agents', 'list'] }),
  });
}

export function useToolMutations(agentId: string) {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: agentKeys.detail(agentId) });
  return {
    add: useMutation({
      mutationFn: (body: { toolKey: string; config?: Record<string, unknown>; permissions?: string[] }) =>
        apiFetch<AgentTool>(`/ai-agents/${agentId}/tools`, { method: 'POST', json: body }),
      onSuccess: done,
    }),
    update: useMutation({
      mutationFn: ({ toolId, ...body }: { toolId: string; config?: Record<string, unknown>; permissions?: string[]; isEnabled?: boolean; description?: string }) =>
        apiFetch<AgentTool>(`/ai-agents/${agentId}/tools/${toolId}`, { method: 'PATCH', json: body }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (toolId: string) => apiFetch<void>(`/ai-agents/${agentId}/tools/${toolId}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  };
}

export function usePlayground(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (messages: Array<{ role: 'user' | 'assistant'; content: string }>) =>
      apiFetch<PlaygroundResult>(`/ai-agents/${agentId}/test`, { method: 'POST', json: { messages } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['ai-agents', 'runs', agentId] });
      void qc.invalidateQueries({ queryKey: agentKeys.metrics(agentId) });
    },
  });
}

export function useSubmitFeedback(agentId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { runId: string; rating: 'up' | 'down'; comment?: string }) =>
      apiFetch<unknown>(`/ai-agents/${agentId}/feedback`, { method: 'POST', json: body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: agentKeys.feedback(agentId) }),
  });
}

export function useKnowledgeSources(p: { page: number; status?: string; type?: string; pageSize?: number }, enabled = true) {
  return useQuery({
    queryKey: agentKeys.sources(p),
    queryFn: () => {
      const q = new URLSearchParams({ page: String(p.page), pageSize: String(p.pageSize ?? 25) });
      if (p.status) q.set('status', p.status);
      if (p.type) q.set('type', p.type);
      return apiFetch<Paginated<KnowledgeSource>>(`/knowledge/sources?${q}`);
    },
    placeholderData: keepPreviousData,
    enabled,
    // Indexing runs in a worker; poll only while something is still being processed.
    refetchInterval: (q) => (q.state.data?.items.some((s) => s.status === 'PENDING' || s.status === 'PROCESSING') ? 2000 : false),
  });
}

export function useSourceMutations() {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: ['knowledge'] });
  return {
    create: useMutation({
      mutationFn: (body: Record<string, unknown>) => apiFetch<KnowledgeSource>('/knowledge/sources', { method: 'POST', json: body }),
      onSuccess: done,
    }),
    upload: useMutation({
      mutationFn: (form: FormData) => apiFetch<KnowledgeSource>('/knowledge/sources/upload', { method: 'POST', body: form }),
      onSuccess: done,
    }),
    reindex: useMutation({
      mutationFn: (id: string) => apiFetch<KnowledgeSource>(`/knowledge/sources/${id}/reindex`, { method: 'POST' }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => apiFetch<void>(`/knowledge/sources/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  };
}

export function searchKnowledge(query: string, sourceIds?: string[]) {
  return apiFetch<{ items: RetrievedChunk[] }>('/knowledge/sources/search', { method: 'POST', json: { query, topK: 5, ...(sourceIds?.length ? { sourceIds } : {}) } });
}
