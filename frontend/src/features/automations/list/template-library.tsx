'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { useTemplates } from '../api';
import { humanize, type WorkflowTemplate } from '../types';
import { InstallTemplateDialog } from './install-template-dialog';

const CATEGORY_LABELS: Record<string, string> = { cod: 'Cash on delivery', orders: 'Orders', cart: 'Cart recovery', engagement: 'Engagement' };

export function inputLabel(key: string): string {
  if (key === 'channelId') return 'WhatsApp number';
  return humanize(key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());
}

const lowerFirst = (s: string) => (s.startsWith('WhatsApp') ? s : s.charAt(0).toLowerCase() + s.slice(1));

// Ready-made flows from GET /automations/templates, set as a classified column: name running into
// what it does, with the inputs it needs listed underneath.
export function TemplateLibrary({ canWrite }: { canWrite: boolean }) {
  const templates = useTemplates();
  const [installing, setInstalling] = useState<WorkflowTemplate | null>(null);
  const groups = new Map<string, WorkflowTemplate[]>();
  for (const t of templates.data?.items ?? []) groups.set(t.category, [...(groups.get(t.category) ?? []), t]);

  return (
    <section aria-labelledby="library" className="grid gap-3 px-4 pt-8 sm:px-6">
      <div className="grid gap-1">
        <h2 id="library" className="run-in text-lg">
          Ready-made flows
        </h2>
        <p className="max-w-[65ch] text-sm text-ink-soft">Each installs as a draft you can review in the builder before publishing. Approved message templates come from Meta, so have their names ready.</p>
      </div>
      {templates.isPending ? (
        <div className="grid gap-2 md:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : templates.isError ? (
        <ErrorState error={templates.error} onRetry={() => void templates.refetch()} />
      ) : (
        [...groups.entries()].map(([category, items]) => (
          <div key={category} className="grid gap-1">
            <h3 className="label-caps border-b border-rule-strong pb-1">{CATEGORY_LABELS[category] ?? humanize(category)}</h3>
            <ul className="grid divide-y divide-rule md:grid-cols-2 md:gap-x-8 md:divide-y-0">
              {items.map((t) => (
                <li key={t.key} className="flex items-start justify-between gap-3 py-3 md:border-b md:border-rule" data-testid={`template-${t.key}`}>
                  <div className="grid min-w-0 gap-1">
                    <p className="text-sm">
                      <span className="run-in text-ink">{t.name}.</span> <span className="text-ink-soft">{t.description}</span>
                    </p>
                    <p className="text-2xs text-ink-muted">
                      Starts on {humanize(t.triggerType)}. Needs {t.inputs.filter((i) => i.required).map((i) => lowerFirst(inputLabel(i.key))).join(', ') || 'nothing extra'}
                      {t.inputs.some((i) => !i.required) ? `; optional ${t.inputs.filter((i) => !i.required).map((i) => lowerFirst(inputLabel(i.key))).join(', ')}` : ''}.
                    </p>
                  </div>
                  {canWrite ? (
                    <Button size="sm" onClick={() => setInstalling(t)} aria-label={`Use ${t.name}`}>
                      Use
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
      {installing ? <InstallTemplateDialog template={installing} onClose={() => setInstalling(null)} /> : null}
    </section>
  );
}
