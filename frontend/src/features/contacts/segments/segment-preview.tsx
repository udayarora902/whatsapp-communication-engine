'use client';

import { useQuery } from '@tanstack/react-query';
import { ApiError, apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { useDebounced } from '@/hooks/use-debounced';
import { formatNumber } from '@/lib/utils';
import { useAttributeDefinitions, useTags } from '../api';
import type { Paginated } from '../types';
import type { RuleOptions } from './condition-row';
import { countConditions, isComplete, type RuleGroup } from './rule-model';

export function useRuleOptions(): RuleOptions {
  const { can } = useAuth();
  const tags = useTags();
  const attributes = useAttributeDefinitions();
  const campaigns = useQuery({
    queryKey: ['campaigns', 'names'],
    queryFn: () => apiFetch<Paginated<{ id: string; name: string }>>('/campaigns?pageSize=100'),
    enabled: can('campaigns:read'),
    staleTime: 60_000,
  });
  return {
    tags: tags.data ?? [],
    attributes: (attributes.data ?? []).map((a) => ({ key: a.key, label: a.label })),
    campaigns: campaigns.data?.items ?? [],
  };
}

// Counts matching contacts as the rules change. Requests wait for a pause in editing and for a
// complete rule tree, and the previous count stays on screen while the next one loads.
export function PreviewCount({ rules }: { rules: RuleGroup }) {
  const serialized = JSON.stringify(rules);
  const debounced = useDebounced(serialized, 500);
  const complete = isComplete(rules);
  const preview = useQuery({
    queryKey: ['segments', 'preview', debounced],
    queryFn: ({ signal }) => apiFetch<{ count: number }>('/segments/preview', { method: 'POST', json: { rules: JSON.parse(debounced) as unknown }, signal }),
    enabled: complete && debounced === serialized,
    placeholderData: (prev) => prev,
    retry: false,
  });
  const ruleErrors = preview.error instanceof ApiError ? ((preview.error.details as { rules?: string[] })?.rules ?? []) : [];
  const stale = !complete || debounced !== serialized || preview.isFetching;

  return (
    <div className="grid gap-1 border-y border-rule-strong py-3" aria-live="polite">
      <span className="label-caps">Matching contacts</span>
      <output data-testid="segment-count" className={`text-2xl font-semibold tabular-nums ${stale ? 'text-ink-muted' : 'text-ink'}`}>
        {preview.data ? formatNumber(preview.data.count) : '...'}
      </output>
      <p className="text-2xs text-ink-muted">
        {!complete
          ? 'Fill in every condition to see the count.'
          : `${countConditions(rules)} conditions. Deleted contacts are never counted.`}
      </p>
      {preview.isError ? (
        <ul className="grid gap-0.5 text-2xs font-medium text-critical">
          {ruleErrors.length > 0 ? ruleErrors.map((r) => <li key={r}>{r}</li>) : <li>{describeError(preview.error)}</li>}
        </ul>
      ) : null}
    </div>
  );
}
