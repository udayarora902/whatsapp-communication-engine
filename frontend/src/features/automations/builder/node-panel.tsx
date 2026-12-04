'use client';

import { Trash2, X } from 'lucide-react';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { StepNode } from '../graph';
import { NODE_META } from '../node-catalog';
import { configIssues } from '../node-schemas';
import { NODE_FORMS } from './forms';
import { clean, NumberInput, SelectInput } from './forms/fields';
import type { NodeIssues } from './use-builder';

// Settings for one step. Edits apply to the canvas immediately; nothing here talks to the server.
export function NodePanel({
  node,
  issues,
  readOnly,
  onChange,
  onDelete,
  onClose,
}: {
  node: StepNode;
  issues?: NodeIssues;
  readOnly: boolean;
  onChange: (patch: { name?: string; config?: StepNode['data']['config'] }) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { type, config, name } = node.data;
  const meta = NODE_META[type];
  const Form = NODE_FORMS[type];
  const errors = configIssues(type, config);
  const set = (patch: Record<string, unknown>) => {
    const next: Record<string, unknown> = { ...config };
    for (const [k, v] of Object.entries(clean(patch))) {
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    onChange({ config: next });
  };
  const retry = (config.retry as { maxAttempts?: number } | undefined)?.maxAttempts;

  return (
    <aside aria-label={`${meta.label} settings`} className="flex min-h-0 flex-col border-l border-rule bg-sheet">
      <header className="flex items-start justify-between gap-2 border-b border-rule px-4 py-3">
        <div className="grid">
          <span className="label-caps">{meta.label}</span>
          <h2 className="run-in text-lg">{name || meta.label}</h2>
        </div>
        <Button variant="ghost" size="icon" aria-label="Close step settings" onClick={onClose}>
          <X />
        </Button>
      </header>
      <fieldset disabled={readOnly} className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto px-4 py-4">
        {issues && issues.errors.length > 0 ? (
          <BoxedListing heading="Fix before publishing">
            <ul className="grid gap-0.5">
              {issues.errors.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </BoxedListing>
        ) : null}
        {issues?.warnings.map((m) => (
          <p key={m} className="text-sm text-[oklch(0.45_0.11_65)]">
            {m}
          </p>
        ))}
        <Field label="Step name">
          <Input value={name ?? ''} maxLength={120} onChange={(e) => onChange({ name: e.target.value })} />
        </Field>
        {Form ? <Form config={config} set={set} errors={errors} /> : <p className="text-sm text-ink-soft">The run stops here.</p>}
        {type !== 'trigger' && type !== 'end' ? (
          <details className="grid gap-3 border-t border-rule pt-3">
            <summary className="cursor-pointer text-sm font-medium">When this step fails</summary>
            <div className="mt-3 grid gap-3">
              <SelectInput
                label="Then"
                value={config.onError ?? 'fail'}
                onChange={(v) => set({ onError: v === 'fail' ? undefined : v })}
                options={[
                  { value: 'fail', label: 'Stop the run as failed' },
                  { value: 'continue', label: 'Continue on the error path' },
                ]}
                hint={config.onError === 'continue' ? 'Connect the red error handle to choose where failed runs go.' : undefined}
              />
              <NumberInput
                label="Attempts"
                value={retry}
                onChange={(v) => set({ retry: v === undefined ? undefined : { maxAttempts: v } })}
                error={errors['retry.maxAttempts']}
                hint="1 to 10. Retries apply to temporary failures such as timeouts."
              />
            </div>
          </details>
        ) : null}
      </fieldset>
      {type !== 'trigger' && !readOnly ? (
        <footer className="flex justify-between gap-2 border-t border-rule px-4 py-3">
          <Button variant="danger" size="sm" onClick={onDelete}>
            <Trash2 /> Delete step
          </Button>
          <Button size="sm" onClick={onClose}>
            Done
          </Button>
        </footer>
      ) : null}
    </aside>
  );
}
