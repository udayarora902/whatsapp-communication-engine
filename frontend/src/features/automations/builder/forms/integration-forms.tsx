'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { CheckInput, KeyValueInput, ListInput, NumberInput, SelectInput, TEMPLATE_HINT, TextInput, type FormProps } from './fields';

export function HttpForm({ config, set, errors }: FormProps) {
  const body = typeof config.body === 'string' ? config.body : config.body ? JSON.stringify(config.body, null, 2) : '';
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-[7rem_1fr] gap-2">
        <SelectInput label="Method" value={config.method} onChange={(v) => set({ method: v })} options={['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ value: m, label: m }))} error={errors.method} />
        <TextInput label="URL" value={config.url} onChange={(v) => set({ url: v })} error={errors.url} placeholder="https://api.example.com/orders" />
      </div>
      <KeyValueInput label="Headers" value={config.headers} onChange={(v) => set({ headers: v })} error={errors.headers} />
      {config.method !== 'GET' ? <TextInput label="Body" multiline value={body} onChange={(v) => set({ body: v })} error={errors.body} hint={`Sent as written. ${TEMPLATE_HINT}`} /> : null}
      <NumberInput label="Timeout (ms)" value={config.timeoutMs} onChange={(v) => set({ timeoutMs: v })} error={errors.timeoutMs} hint="100 to 30000." />
      <TextInput label="Save response as" value={config.saveAs} onChange={(v) => set({ saveAs: v })} error={errors.saveAs} hint="Later steps read it as context.<name>." />
      <CheckInput label="Allow private network targets" checked={config.allowPrivateTargets === true} onChange={(v) => set({ allowPrivateTargets: v || undefined })} hint="Off by default to block requests into internal networks." />
    </div>
  );
}

interface AgentOption {
  id: string;
  name: string;
  status: string;
}

export function AiAgentForm({ config, set, errors }: FormProps) {
  const { can } = useAuth();
  const agents = useQuery({
    queryKey: ['ai-agents', 'list', { page: 1, pageSize: 100 }],
    queryFn: () => apiFetch<{ items: AgentOption[] }>('/ai-agents?page=1&pageSize=100'),
    enabled: can('ai_agents:read'),
  });
  if (!can('ai_agents:read') || agents.isError) {
    return <TextInput label="Agent id" value={config.agentId} onChange={(v) => set({ agentId: v })} error={errors.agentId} />;
  }
  return (
    <SelectInput
      label="AI agent"
      value={config.agentId}
      onChange={(v) => set({ agentId: v })}
      error={errors.agentId}
      placeholder={agents.isPending ? 'Loading agents' : 'Choose an agent'}
      options={(agents.data?.items ?? []).map((a) => ({ value: a.id, label: `${a.name} (${a.status.toLowerCase()})` }))}
      hint="The agent answers in the conversation and can hand over to a person."
    />
  );
}

export function SheetsForm({ config, set, errors }: FormProps) {
  return (
    <div className="grid gap-3">
      <TextInput label="Google connection id" value={config.integrationId} onChange={(v) => set({ integrationId: v })} error={errors.integrationId} hint="From Settings, Integrations." />
      <TextInput label="Spreadsheet id" value={config.spreadsheetId} onChange={(v) => set({ spreadsheetId: v })} error={errors.spreadsheetId} hint="The long id in the sheet's URL." />
      <TextInput label="Sheet tab" value={config.sheetName} onChange={(v) => set({ sheetName: v })} error={errors.sheetName} />
      <ListInput label="Columns" value={config.columns} onChange={(v) => set({ columns: v })} error={errors.columns} hint={`One column per line, left to right. ${TEMPLATE_HINT}`} />
    </div>
  );
}
