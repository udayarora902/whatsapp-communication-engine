'use client';

import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { OPERATORS, UNARY_OPERATORS, type ConditionGroup, type ConditionRule, type Operator } from '../../types';
import type { FormProps } from './fields';

const OPERATOR_LABELS: Record<Operator, string> = {
  eq: 'equals',
  neq: 'does not equal',
  gt: 'is greater than',
  gte: 'is at least',
  lt: 'is less than',
  lte: 'is at most',
  contains: 'contains',
  not_contains: 'does not contain',
  starts_with: 'starts with',
  in: 'is one of',
  not_in: 'is not one of',
  is_set: 'is set',
  is_not_set: 'is not set',
  matches_regex: 'matches pattern',
  has_tag: 'has tag',
  not_has_tag: 'does not have tag',
  in_segment: 'is in segment',
};

const FIELD_SUGGESTIONS = ['event.payload.text', 'event.payload.type', 'reply.id', 'contact.firstName', 'contact.tags', 'contact.attributes.city', 'event.payload.totalAmount', 'event.payload.paymentMethod'];
const LIST_OPS: Operator[] = ['in', 'not_in'];
const NUMBER_OPS: Operator[] = ['gt', 'gte', 'lt', 'lte'];

// Converts what was typed into the value the evaluator compares against.
function toRight(op: Operator, raw: string): unknown {
  if (raw === '') return undefined;
  if (LIST_OPS.includes(op)) return raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (NUMBER_OPS.includes(op) && raw.trim() !== '' && !Number.isNaN(Number(raw))) return Number(raw);
  return raw;
}

function fromRight(right: unknown): string {
  if (Array.isArray(right)) return right.join(', ');
  if (right === undefined || right === null) return '';
  if (typeof right === 'object') return String((right as { path?: unknown }).path ?? '');
  return String(right);
}

function RuleRow({ rule, onChange, onRemove, error, index }: { rule: ConditionRule; onChange: (r: ConditionRule) => void; onRemove: () => void; error?: string; index: number }) {
  const isPath = typeof rule.right === 'object' && rule.right !== null && !Array.isArray(rule.right);
  const unary = UNARY_OPERATORS.includes(rule.operator);
  return (
    <li className="grid gap-1.5 border-l-2 border-rule pl-2.5">
      <div className="grid grid-cols-[1fr_auto] gap-1.5">
        <Input aria-label={`Rule ${index + 1} field`} list="condition-fields" value={rule.left} placeholder="event.payload.text" onChange={(e) => onChange({ ...rule, left: e.target.value })} />
        <Button size="icon" variant="ghost" aria-label={`Remove rule ${index + 1}`} onClick={onRemove}>
          <X />
        </Button>
      </div>
      <Select aria-label={`Rule ${index + 1} operator`} value={rule.operator} onChange={(e) => {
        const op = e.target.value as Operator;
        onChange({ left: rule.left, operator: op, ...(UNARY_OPERATORS.includes(op) ? {} : { right: rule.right }) });
      }}>
        {OPERATORS.map((op) => (
          <option key={op} value={op}>
            {OPERATOR_LABELS[op]}
          </option>
        ))}
      </Select>
      {unary ? null : (
        <div className="grid grid-cols-[1fr_auto] items-center gap-1.5">
          <Input
            aria-label={`Rule ${index + 1} value`}
            value={fromRight(rule.right)}
            placeholder={isPath ? 'contact.attributes.pincode' : LIST_OPS.includes(rule.operator) ? 'a, b, c' : 'value'}
            onChange={(e) => onChange({ ...rule, right: isPath ? { path: e.target.value } : toRight(rule.operator, e.target.value) })}
          />
          <label className="flex items-center gap-1 text-2xs text-ink-soft">
            <input type="checkbox" checked={isPath} onChange={(e) => onChange({ ...rule, right: e.target.checked ? { path: fromRight(rule.right) } : fromRight(rule.right) || undefined })} />
            field
          </label>
        </div>
      )}
      {error ? <p role="alert" className="text-2xs font-medium text-critical">{error}</p> : null}
    </li>
  );
}

function GroupEditor({ group, onChange, errors, prefix, depth, onRemove }: {
  group: ConditionGroup;
  onChange: (g: ConditionGroup) => void;
  errors: Record<string, string>;
  prefix: string;
  depth: number;
  onRemove?: () => void;
}) {
  const ruleError = (i: number) =>
    Object.entries(errors).find(([k]) => k.startsWith(`${prefix}.rules.${i}`))?.[1];
  return (
    <fieldset className="grid gap-2">
      <legend className="flex w-full items-center justify-between gap-2 pb-1 text-sm">
        <span className="flex items-center gap-2">
          Match
          <Select aria-label="Combine rules with" className="h-7 w-auto" value={group.combinator} onChange={(e) => onChange({ ...group, combinator: e.target.value as 'and' | 'or' })}>
            <option value="and">all rules</option>
            <option value="or">any rule</option>
          </Select>
        </span>
        {onRemove ? (
          <Button size="sm" variant="ghost" onClick={onRemove}>
            Remove group
          </Button>
        ) : null}
      </legend>
      <ul className="grid gap-3">
        {group.rules.map((rule, i) => (
          <RuleRow
            key={i}
            index={i}
            rule={rule}
            error={ruleError(i)}
            onChange={(r) => onChange({ ...group, rules: group.rules.map((x, j) => (j === i ? r : x)) })}
            onRemove={() => onChange({ ...group, rules: group.rules.filter((_, j) => j !== i) })}
          />
        ))}
      </ul>
      {errors[`${prefix}.rules`] ? <p role="alert" className="text-2xs font-medium text-critical">{errors[`${prefix}.rules`]}</p> : null}
      {(group.groups ?? []).map((g, i) => (
        <div key={i} className="border-l-2 border-spot/40 pl-3">
          <GroupEditor
            group={g}
            depth={depth + 1}
            prefix={`${prefix}.groups.${i}`}
            errors={errors}
            onChange={(next) => onChange({ ...group, groups: (group.groups ?? []).map((x, j) => (j === i ? next : x)) })}
            onRemove={() => {
              const groups = (group.groups ?? []).filter((_, j) => j !== i);
              onChange({ combinator: group.combinator, rules: group.rules, ...(groups.length ? { groups } : {}) });
            }}
          />
        </div>
      ))}
      <div className="flex gap-1">
        <Button size="sm" variant="ghost" onClick={() => onChange({ ...group, rules: [...group.rules, { left: '', operator: 'eq', right: '' }] })}>
          <Plus /> Add rule
        </Button>
        {depth < 2 ? (
          <Button size="sm" variant="ghost" onClick={() => onChange({ ...group, groups: [...(group.groups ?? []), { combinator: 'or', rules: [{ left: '', operator: 'eq', right: '' }] }] })}>
            <Plus /> Add group
          </Button>
        ) : null}
      </div>
    </fieldset>
  );
}

export function ConditionForm({ config, set, errors }: FormProps) {
  const group = (config.condition as ConditionGroup | undefined) ?? { combinator: 'and', rules: [] };
  return (
    <div className="grid gap-2">
      <datalist id="condition-fields">
        {FIELD_SUGGESTIONS.map((f) => (
          <option key={f} value={f} />
        ))}
      </datalist>
      <GroupEditor group={group} prefix="condition" depth={0} errors={errors} onChange={(g) => set({ condition: g })} />
      <p className="text-2xs text-ink-muted">Runs that match take the true path; all others take false.</p>
    </div>
  );
}
