'use client';

import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ConditionRow, type RuleOptions } from './condition-row';
import { MAX_DEPTH, newCondition, type Combinator, type RuleGroup } from './rule-model';

interface Props {
  group: RuleGroup;
  depth?: number;
  options: RuleOptions;
  onChange: (group: RuleGroup) => void;
  onRemove?: () => void;
}

// Nested and/or groups. Depth is capped at the server's limit; nested groups are set off by a
// left rule, not a box, so the tree reads like an indented outline.
export function RuleGroupEditor({ group, depth = 1, options, onChange, onRemove }: Props) {
  const groups = group.groups ?? [];
  const setCombinator = (combinator: Combinator) => onChange({ ...group, combinator });
  const empty = group.conditions.length === 0 && groups.length === 0;
  return (
    <div className={cn('grid gap-1', depth > 1 && 'border-l-2 border-rule-strong pl-3')} role="group" aria-label={depth === 1 ? 'Rules' : `Nested group, level ${depth}`}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-ink-soft">Match</span>
        <div className="inline-flex rounded-control border border-rule-strong" role="radiogroup" aria-label="Combine conditions with">
          {(['and', 'or'] as const).map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={group.combinator === c}
              onClick={() => setCombinator(c)}
              className={cn('h-7 px-2.5 text-sm first:rounded-l-control last:rounded-r-control', group.combinator === c ? 'bg-spot text-spot-ink' : 'bg-sheet text-ink-soft hover:bg-paper')}
            >
              {c === 'and' ? 'all' : 'any'}
            </button>
          ))}
        </div>
        <span className="text-ink-soft">of these</span>
        {onRemove ? (
          <Button variant="ghost" size="sm" className="ml-auto" onClick={onRemove}>
            <X /> Remove group
          </Button>
        ) : null}
      </div>
      {empty && depth === 1 ? <p className="py-2 text-sm text-ink-muted">No conditions: the segment matches every contact.</p> : null}
      <ul className="divide-y divide-rule">
        {group.conditions.map((c, i) => (
          <ConditionRow
            key={i}
            c={c}
            options={options}
            onChange={(next) => onChange({ ...group, conditions: group.conditions.map((x, j) => (j === i ? next : x)) })}
            onRemove={() => onChange({ ...group, conditions: group.conditions.filter((_, j) => j !== i) })}
          />
        ))}
      </ul>
      {groups.map((g, i) => (
        <RuleGroupEditor
          key={`g${i}`}
          group={g}
          depth={depth + 1}
          options={options}
          onChange={(next) => onChange({ ...group, groups: groups.map((x, j) => (j === i ? next : x)) })}
          onRemove={() => onChange({ ...group, groups: groups.filter((_, j) => j !== i) })}
        />
      ))}
      <div className="flex flex-wrap gap-1 pt-1">
        <Button size="sm" variant="ghost" onClick={() => onChange({ ...group, conditions: [...group.conditions, newCondition()] })}>
          <Plus /> Condition
        </Button>
        {depth < MAX_DEPTH ? (
          <Button size="sm" variant="ghost" onClick={() => onChange({ ...group, groups: [...groups, { combinator: group.combinator === 'and' ? 'or' : 'and', conditions: [newCondition()] }] })}>
            <Plus /> Group
          </Button>
        ) : null}
      </div>
    </div>
  );
}
