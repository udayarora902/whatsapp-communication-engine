'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import type {
  ChannelOption,
  Execution,
  ExecutionDetail,
  Paginated,
  ValidationResult,
  Workflow,
  WorkflowDefinition,
  WorkflowDetail,
  WorkflowTemplate,
  WorkflowVersion,
} from './types';

function query(params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : '';
}

export const automationKeys = {
  all: ['automations'] as const,
  list: (p: object) => ['automations', 'list', p] as const,
  detail: (id: string) => ['automations', 'detail', id] as const,
  templates: ['automations', 'templates'] as const,
  executions: (p: object) => ['automations', 'executions', p] as const,
  execution: (id: string) => ['automations', 'execution', id] as const,
};

export function useWorkflows(p: { status?: string; triggerType?: string; page: number; pageSize?: number }, enabled = true) {
  return useQuery({
    queryKey: automationKeys.list(p),
    queryFn: () => apiFetch<Paginated<Workflow>>(`/automations${query({ pageSize: 25, ...p })}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useWorkflow(id: string) {
  return useQuery({
    queryKey: automationKeys.detail(id),
    queryFn: () => apiFetch<WorkflowDetail>(`/automations/${id}`),
    // The builder owns the working copy; refetching on focus would only churn the header.
    refetchOnWindowFocus: false,
  });
}

export function useTemplates(enabled = true) {
  return useQuery({
    queryKey: automationKeys.templates,
    queryFn: () => apiFetch<{ items: WorkflowTemplate[] }>('/automations/templates'),
    staleTime: 10 * 60_000,
    enabled,
  });
}

export function useExecutions(
  p: { status?: string; workflowId?: string; from?: string; to?: string; page: number; pageSize?: number },
  opts: { enabled?: boolean; live?: boolean } = {},
) {
  return useQuery({
    queryKey: automationKeys.executions(p),
    queryFn: () => apiFetch<Paginated<Execution>>(`/automations/executions${query({ pageSize: 25, ...p })}`),
    placeholderData: keepPreviousData,
    enabled: opts.enabled ?? true,
    refetchInterval: opts.live ? 5000 : false,
  });
}

export function useExecution(id: string) {
  return useQuery({
    queryKey: automationKeys.execution(id),
    queryFn: () => apiFetch<ExecutionDetail>(`/automations/executions/${id}`),
    // Live runs change step by step; finished runs never change again.
    refetchInterval: (q) => (q.state.data && ['RUNNING', 'WAITING'].includes(q.state.data.status) ? 3000 : false),
  });
}

export function useChannels(enabled = true) {
  return useQuery({
    queryKey: ['channels'],
    queryFn: () => apiFetch<ChannelOption[]>('/channels'),
    staleTime: 60_000,
    enabled,
  });
}

export function validateDefinition(definition: WorkflowDefinition) {
  return apiFetch<ValidationResult>('/automations/validate', { method: 'POST', json: { definition } });
}

function useWorkflowAction(id: string, path: 'pause' | 'resume' | 'archive' | 'duplicate') {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<WorkflowDetail>(`/automations/${id}/${path}`, { method: 'POST' }),
    onSuccess: (data) => {
      // Duplicate returns a different workflow; only the others describe this one.
      if (path !== 'duplicate') qc.setQueryData(automationKeys.detail(id), data);
      void qc.invalidateQueries({ queryKey: ['automations', 'list'] });
    },
  });
}

export function useWorkflowMutations(id: string) {
  const qc = useQueryClient();
  const pause = useWorkflowAction(id, 'pause');
  const resume = useWorkflowAction(id, 'resume');
  const archive = useWorkflowAction(id, 'archive');
  const duplicate = useWorkflowAction(id, 'duplicate');
  const saveVersion = useMutation({
    mutationFn: (definition: WorkflowDefinition) =>
      apiFetch<WorkflowVersion>(`/automations/${id}/versions`, { method: 'POST', json: { definition } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: automationKeys.detail(id) }),
  });
  const publish = useMutation({
    mutationFn: (versionId: string) =>
      apiFetch<WorkflowDetail>(`/automations/${id}/versions/${versionId}/publish`, { method: 'POST' }),
    onSuccess: (data) => {
      qc.setQueryData(automationKeys.detail(id), data);
      void qc.invalidateQueries({ queryKey: ['automations', 'list'] });
    },
  });
  const rename = useMutation({
    mutationFn: (body: { name: string; description?: string }) =>
      apiFetch<WorkflowDetail>(`/automations/${id}`, { method: 'PATCH', json: body }),
    onSuccess: (data) => {
      qc.setQueryData(automationKeys.detail(id), data);
      void qc.invalidateQueries({ queryKey: ['automations', 'list'] });
    },
  });
  return { saveVersion, publish, rename, pause, resume, archive, duplicate };
}

export function useCreateWorkflow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; triggerType: string; definition: WorkflowDefinition; triggerConfig?: object }) =>
      apiFetch<{ workflow: WorkflowDetail; webhookSecret?: string }>('/automations', { method: 'POST', json: body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['automations', 'list'] }),
  });
}

export function useInstallTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...body }: { key: string; name?: string; inputs: Record<string, unknown> }) =>
      apiFetch<WorkflowDetail>(`/automations/templates/${encodeURIComponent(key)}/install`, { method: 'POST', json: body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['automations', 'list'] }),
  });
}

export function useExecutionActions(id: string) {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: ['automations'] });
  return {
    cancel: useMutation({
      mutationFn: () => apiFetch<Execution>(`/automations/executions/${id}/cancel`, { method: 'POST' }),
      onSuccess: done,
    }),
    retry: useMutation({
      mutationFn: () => apiFetch<Execution>(`/automations/executions/${id}/retry`, { method: 'POST' }),
      onSuccess: done,
    }),
  };
}
