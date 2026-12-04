'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { describeError } from '@/lib/api/client';
import { useToolMutations } from '../api';
import type { AgentTool, ToolCatalogEntry } from '../types';

const LIST_KEYS = new Set(['allowedKeys', 'allowedTags', 'allowedBaseUrls']);
const OBJECT_KEYS = new Set(['headers', 'secrets']);
const KEY_HINTS: Record<string, string> = {
  allowedKeys: 'Contact attributes it may change, one per line.',
  allowedTags: 'Tags it may add, one per line.',
  allowedBaseUrls: 'Only URLs starting with one of these are called, one per line.',
  urlTemplate: 'For example https://api.example.com/orders/{{orderId}}.',
  headers: 'One per line as Name: value. Not secret.',
  secrets: 'One per line as NAME: value. Encrypted and never shown again; reference as {{secrets.NAME}}.',
  userId: 'Member who receives created tickets.',
  teamId: 'Team that receives handovers or tickets.',
};

type Draft = Record<string, string | boolean>;

function toDraft(entry: ToolCatalogEntry, config: Record<string, unknown>): Draft {
  const out: Draft = {};
  for (const key of entry.configKeys) {
    if (key === 'secretCiphertext' || key === 'secrets') continue;
    const v = config[key];
    if (key === 'allowPrivateTargets') out[key] = v === true;
    else if (LIST_KEYS.has(key)) out[key] = Array.isArray(v) ? v.join('\n') : '';
    else if (OBJECT_KEYS.has(key)) out[key] = v && typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${k}: ${String(x)}`).join('\n') : '';
    else out[key] = v === undefined || v === null ? '' : String(v);
  }
  out.secrets = '';
  return out;
}

function parsePairs(text: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const i = line.indexOf(':');
    if (i <= 0) return null;
    out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

// Only keys the catalog lists are sent: the API rejects anything else (including secretKeys,
// which it adds to the public view of a tool).
export function ToolConfigSheet({ agentId, tool, entry, onClose }: { agentId: string; tool: AgentTool; entry: ToolCatalogEntry; onClose: () => void }) {
  const { update } = useToolMutations(agentId);
  const [draft, setDraft] = useState<Draft>(() => toDraft(entry, tool.config));
  const [perms, setPerms] = useState<string[]>(tool.permissions);
  const [error, setError] = useState<string | null>(null);
  const storedSecrets = Array.isArray(tool.config.secretKeys) ? (tool.config.secretKeys as string[]) : [];

  const save = async () => {
    const config: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(draft)) {
      if (!entry.configKeys.includes(key)) continue;
      if (typeof value === 'boolean') config[key] = value;
      else if (LIST_KEYS.has(key)) config[key] = value.split('\n').map((s) => s.trim()).filter(Boolean);
      else if (OBJECT_KEYS.has(key)) {
        if (key === 'secrets' && !value.trim()) continue;
        const pairs = parsePairs(value);
        if (!pairs) return setError(`Write ${key} as one Name: value pair per line.`);
        config[key] = pairs;
      } else if (value.trim()) config[key] = value.trim();
    }
    if (typeof config.urlTemplate === 'string' && !/^https?:\/\//i.test(config.urlTemplate)) return setError('The URL must start with http:// or https://');
    setError(null);
    try {
      await update.mutateAsync({ toolId: tool.id, config, permissions: perms });
      toast.success(`${entry.key.replace(/_/g, ' ')} saved`);
      onClose();
    } catch (e) {
      setError(describeError(e));
    }
  };

  const keys = entry.configKeys.filter((k) => k !== 'secretCiphertext');
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Configure ${entry.key.replace(/_/g, ' ')}`}
      description={entry.description}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => void save()} loading={update.isPending}>
            Save tool
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {keys.length === 0 ? <p className="text-sm text-ink-soft">This tool has no settings.</p> : null}
        {keys.map((key) => {
          const value = draft[key];
          const set = (v: string | boolean) => setDraft((d) => ({ ...d, [key]: v }));
          if (key === 'allowPrivateTargets') {
            return (
              <label key={key} className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-[var(--color-spot)]" checked={value === true} onChange={(e) => set(e.target.checked)} />
                Allow private network targets
              </label>
            );
          }
          if (key === 'method') {
            return (
              <Field key={key} label="Method">
                <Select value={String(value ?? '')} onChange={(e) => set(e.target.value)}>
                  <option value="">Default</option>
                  {['GET', 'POST', 'PUT', 'PATCH'].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </Select>
              </Field>
            );
          }
          const label = key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
          const hint = key === 'secrets' && storedSecrets.length ? `${KEY_HINTS.secrets} Stored now: ${storedSecrets.join(', ')}. Leave empty to keep them.` : KEY_HINTS[key];
          return (
            <Field key={key} label={label} hint={hint}>
              {LIST_KEYS.has(key) || OBJECT_KEYS.has(key) ? (
                <Textarea className="min-h-16 font-mono text-xs" value={String(value ?? '')} onChange={(e) => set(e.target.value)} autoComplete="off" />
              ) : (
                <Input value={String(value ?? '')} onChange={(e) => set(e.target.value)} />
              )}
            </Field>
          );
        })}
        <fieldset className="grid gap-1 border-t border-rule pt-3">
          <legend className="text-sm font-medium">Permissions</legend>
          <p className="text-2xs text-ink-muted">The tool can only do what these allow, whatever the model asks for.</p>
          {[...new Set([...entry.requiredPermissions, ...perms])].map((p) => (
            <label key={p} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--color-spot)]" checked={perms.includes(p)} onChange={(e) => setPerms(e.target.checked ? [...perms, p] : perms.filter((x) => x !== p))} />
              <code className="text-xs">{p}</code>
              {entry.requiredPermissions.includes(p) && !perms.includes(p) ? <span className="text-2xs text-critical">needed to run</span> : null}
            </label>
          ))}
          {entry.requiredPermissions.length === 0 && perms.length === 0 ? <p className="text-sm text-ink-soft">Needs no permissions.</p> : null}
        </fieldset>
        {error ? (
          <p role="alert" className="text-sm font-medium text-critical">
            {error}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}
