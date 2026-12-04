'use client';

import { Plus, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import type { NodeConfig } from '../../types';

// Every node form edits the node's config in place: the canvas updates as you type and the Zod
// mirror of the backend validator reports problems next to the field.
export interface FormProps {
  config: NodeConfig;
  set: (patch: Record<string, unknown>) => void;
  errors: Record<string, string>;
}

// Empty optional fields are removed instead of stored as "", which the backend would reject.
export function clean(patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) out[k] = v === '' || (typeof v === 'number' && Number.isNaN(v)) ? undefined : v;
  return out;
}

export function TextInput(props: { label: string; value: unknown; onChange: (v: string) => void; error?: string; hint?: ReactNode; placeholder?: string; multiline?: boolean }) {
  const { label, value, onChange, error, hint, placeholder, multiline } = props;
  const v = typeof value === 'string' ? value : '';
  return (
    <Field label={label} error={error} hint={hint}>
      {multiline ? (
        <Textarea value={v} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <Input value={v} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </Field>
  );
}

export function NumberInput(props: { label: string; value: unknown; onChange: (v: number | undefined) => void; error?: string; hint?: ReactNode; step?: number }) {
  const { label, value, onChange, error, hint, step } = props;
  return (
    <Field label={label} error={error} hint={hint}>
      <Input
        type="number"
        inputMode="decimal"
        step={step ?? 1}
        value={typeof value === 'number' ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
      />
    </Field>
  );
}

export function SelectInput(props: { label: string; value: unknown; onChange: (v: string) => void; options: Array<{ value: string; label: string }>; error?: string; hint?: ReactNode; placeholder?: string }) {
  const { label, value, onChange, options, error, hint, placeholder } = props;
  return (
    <Field label={label} error={error} hint={hint}>
      <Select value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)}>
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

export function CheckInput({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-spot)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="grid">
        <span className="font-medium">{label}</span>
        {hint ? <span className="text-2xs text-ink-muted">{hint}</span> : null}
      </span>
    </label>
  );
}

// One value per line keeps lists (cases, tags, reply ids, columns) editable with a plain textarea.
export function ListInput(props: { label: string; value: unknown; onChange: (v: string[] | undefined) => void; error?: string; hint?: ReactNode }) {
  const { label, value, onChange, error, hint } = props;
  const list = Array.isArray(value) ? (value as unknown[]).map(String) : [];
  const [text, setText] = useState(list.join('\n'));
  return (
    <Field label={label} error={error} hint={hint ?? 'One per line'}>
      <Textarea
        className="min-h-16 font-mono text-xs"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const items = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
          onChange(items.length ? items : undefined);
        }}
      />
    </Field>
  );
}

export function KeyValueInput(props: { label: string; value: unknown; onChange: (v: Record<string, string> | undefined) => void; error?: string; hint?: ReactNode }) {
  const { label, value, onChange, error, hint } = props;
  const initial = value && typeof value === 'object' ? Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]) : [];
  const [rows, setRows] = useState<string[][]>(initial.length ? initial : []);
  const commit = (next: string[][]) => {
    setRows(next);
    const entries = next.filter(([k]) => k?.trim());
    onChange(entries.length ? Object.fromEntries(entries.map(([k, v]) => [k!.trim(), v ?? ''])) : undefined);
  };
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      {rows.map(([k, v], i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
          <Input aria-label={`${label} key ${i + 1}`} value={k} placeholder="key" onChange={(e) => commit(rows.map((r, j) => (j === i ? [e.target.value, r[1] ?? ''] : r)))} />
          <Input aria-label={`${label} value ${i + 1}`} value={v} placeholder="value" onChange={(e) => commit(rows.map((r, j) => (j === i ? [r[0] ?? '', e.target.value] : r)))} />
          <Button size="icon" variant="ghost" aria-label={`Remove ${label} row ${i + 1}`} onClick={() => commit(rows.filter((_, j) => j !== i))}>
            <X />
          </Button>
        </div>
      ))}
      <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setRows([...rows, ['', '']])}>
        <Plus /> Add row
      </Button>
      {hint ? <p className="text-2xs text-ink-muted">{hint}</p> : null}
      {error ? <p role="alert" className="text-2xs font-medium text-critical">{error}</p> : null}
    </fieldset>
  );
}

export const TEMPLATE_HINT = 'Supports {{contact.firstName}}, {{event.payload.text}} and other context fields.';
