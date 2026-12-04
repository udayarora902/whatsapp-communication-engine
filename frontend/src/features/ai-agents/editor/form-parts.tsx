'use client';

import type { ReactNode } from 'react';
import { Controller, type Control } from 'react-hook-form';
import { Switch } from '@/components/ui/switch';
import type { AgentValues } from './agent-schema';

export function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid gap-3 border-t border-rule pt-5 md:grid-cols-[14rem_1fr] md:gap-8">
      <div className="grid content-start gap-1">
        <h2 id={id} className="run-in text-base">
          {title}
        </h2>
        {description ? <p className="text-sm text-ink-soft">{description}</p> : null}
      </div>
      <div className="grid content-start gap-3">{children}</div>
    </section>
  );
}

type BoolField = { [K in keyof AgentValues]: AgentValues[K] extends boolean ? K : never }[keyof AgentValues];

export function SwitchField({ control, name, label, hint }: { control: Control<AgentValues>; name: BoolField; label: string; hint?: string }) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div className="flex items-start justify-between gap-4">
          <div className="grid">
            <span id={`${name}-label`} className="text-sm font-medium">
              {label}
            </span>
            {hint ? <span className="text-2xs text-ink-muted">{hint}</span> : null}
          </div>
          <Switch aria-labelledby={`${name}-label`} checked={field.value as boolean} onCheckedChange={field.onChange} />
        </div>
      )}
    />
  );
}

// A checkbox list for choosing several ids, sized for tens of options rather than thousands.
export function MultiCheck({
  control,
  name,
  label,
  options,
  empty,
  error,
}: {
  control: Control<AgentValues>;
  name: 'knowledgeSourceIds' | 'channelIds';
  label: string;
  options: Array<{ value: string; label: string; meta?: ReactNode }>;
  empty: ReactNode;
  error?: string;
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <fieldset className="grid gap-1">
          <legend className="mb-1 text-sm font-medium">{label}</legend>
          {options.length === 0 ? <p className="text-sm text-ink-soft">{empty}</p> : null}
          <ul className="grid max-h-56 gap-0.5 overflow-y-auto">
            {options.map((o) => {
              const checked = field.value.includes(o.value);
              return (
                <li key={o.value}>
                  <label className="flex items-center gap-2 rounded-control px-1 py-1 text-sm hover:bg-paper-sunk">
                    <input
                      type="checkbox"
                      className="size-4 accent-[var(--color-spot)]"
                      checked={checked}
                      onChange={() => field.onChange(checked ? field.value.filter((v) => v !== o.value) : [...field.value, o.value])}
                    />
                    <span className="min-w-0 flex-1 truncate">{o.label}</span>
                    {o.meta}
                  </label>
                </li>
              );
            })}
          </ul>
          {error ? <p role="alert" className="text-2xs font-medium text-critical">{error}</p> : null}
        </fieldset>
      )}
    />
  );
}
