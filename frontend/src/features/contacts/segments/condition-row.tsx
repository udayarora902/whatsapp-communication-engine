'use client';

import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { OPT_IN_LABELS, OPT_IN_STATUSES } from '../types';
import {
  DAYS,
  defaultValue,
  FIELDS,
  kindOf,
  LIST,
  OPERATORS_BY_KIND,
  operatorLabel,
  UNARY,
  type EngagementValue,
  type FieldKind,
  type RuleCondition,
} from './rule-model';

export interface RuleOptions {
  tags: Array<{ id: string; name: string }>;
  attributes: Array<{ key: string; label: string }>;
  campaigns: Array<{ id: string; name: string }>;
}

const NUMERIC = /^-?\d+(\.\d+)?$/;

function parseList(text: string, numeric: boolean): Array<string | number> {
  return text
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean)
    .map((v) => (numeric && NUMERIC.test(v) ? Number(v) : v));
}

function ValueInput({ c, kind, options, onChange }: { c: RuleCondition; kind: FieldKind; options: RuleOptions; onChange: (value: RuleCondition['value']) => void }) {
  const label = 'Value';
  if (UNARY.includes(c.operator)) return null;
  if (kind === 'engagement') {
    const v = (c.value ?? {}) as EngagementValue;
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <Select aria-label="Campaign" className="w-auto max-w-56" value={v.campaignId ?? ''} onChange={(e) => onChange({ ...v, campaignId: e.target.value || undefined })}>
          <option value="">Any campaign</option>
          {options.campaigns.map((cm) => (
            <option key={cm.id} value={cm.id}>
              {cm.name}
            </option>
          ))}
        </Select>
        <span className="text-sm text-ink-muted">in the last</span>
        <Input
          aria-label="Days"
          type="number"
          min={1}
          max={365}
          className="w-20"
          value={v.withinDays ?? ''}
          onChange={(e) => onChange({ ...v, withinDays: e.target.value ? Math.trunc(Number(e.target.value)) : undefined })}
        />
        <span className="text-sm text-ink-muted">days</span>
      </div>
    );
  }
  if (kind === 'tag') {
    return (
      <Select aria-label="Tag" className="w-auto max-w-56" value={String(c.value ?? '')} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a tag</option>
        {options.tags.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
          </option>
        ))}
      </Select>
    );
  }
  if (DAYS.includes(c.operator)) {
    return <Input aria-label="Days" type="number" min={0} max={36500} className="w-24" value={typeof c.value === 'number' ? c.value : ''} onChange={(e) => onChange(e.target.value === '' ? '' : Math.trunc(Number(e.target.value)))} />;
  }
  if (kind === 'enum' && !LIST.includes(c.operator)) {
    return (
      <Select aria-label={label} className="w-auto" value={String(c.value ?? '')} onChange={(e) => onChange(e.target.value)}>
        {OPT_IN_STATUSES.map((s) => (
          <option key={s} value={s}>
            {OPT_IN_LABELS[s]}
          </option>
        ))}
      </Select>
    );
  }
  const numeric = kind === 'number';
  const type = kind === 'date' ? 'date' : numeric ? 'number' : 'text';
  if (c.operator === 'between') {
    const [from, to] = Array.isArray(c.value) ? c.value : ['', ''];
    const cast = (v: string) => (numeric || (kind === 'attribute' && NUMERIC.test(v)) ? (v === '' ? '' : Number(v)) : v);
    return (
      <div className="flex items-center gap-1.5">
        <Input aria-label="From" type={type} className="w-36" value={String(from ?? '')} onChange={(e) => onChange([cast(e.target.value), to ?? ''])} />
        <span className="text-sm text-ink-muted">and</span>
        <Input aria-label="To" type={type} className="w-36" value={String(to ?? '')} onChange={(e) => onChange([from ?? '', cast(e.target.value)])} />
      </div>
    );
  }
  if (LIST.includes(c.operator)) {
    const text = Array.isArray(c.value) ? c.value.join(', ') : '';
    return (
      <Input
        aria-label="Values, comma separated"
        placeholder={kind === 'enum' ? 'OPTED_IN, UNKNOWN' : 'Comma separated'}
        className="w-56"
        defaultValue={text}
        onBlur={(e) => onChange(parseList(e.target.value, numeric || kind === 'attribute'))}
      />
    );
  }
  return (
    <Input
      aria-label={label}
      type={type}
      className="w-44"
      value={c.value === null || c.value === undefined ? '' : String(c.value)}
      onChange={(e) => {
        const raw = e.target.value;
        const comparing = ['gt', 'gte', 'lt', 'lte'].includes(c.operator);
        onChange(numeric ? (raw === '' ? '' : Number(raw)) : kind === 'attribute' && comparing && NUMERIC.test(raw) ? Number(raw) : raw);
      }}
    />
  );
}

export function ConditionRow({ c, options, onChange, onRemove }: { c: RuleCondition; options: RuleOptions; onChange: (c: RuleCondition) => void; onRemove: () => void }) {
  const kind = kindOf(c.field);
  const operators = OPERATORS_BY_KIND[kind];
  return (
    <li className="flex flex-wrap items-center gap-1.5 py-1.5">
      <Select
        aria-label="Field"
        className="w-auto"
        value={c.field}
        onChange={(e) => {
          const field = e.target.value;
          const nextKind = kindOf(field);
          const operator = OPERATORS_BY_KIND[nextKind][0] ?? 'eq';
          onChange({ field, operator, value: defaultValue(nextKind, operator), attributeKey: nextKind === 'attribute' ? options.attributes[0]?.key : undefined });
        }}
      >
        {FIELDS.map((f) => (
          <option key={f.field} value={f.field}>
            {f.label}
          </option>
        ))}
      </Select>
      {kind === 'attribute' ? (
        options.attributes.length > 0 ? (
          <Select aria-label="Attribute" className="w-auto" value={c.attributeKey ?? ''} onChange={(e) => onChange({ ...c, attributeKey: e.target.value })}>
            {options.attributes.map((a) => (
              <option key={a.key} value={a.key}>
                {a.label}
              </option>
            ))}
          </Select>
        ) : (
          <Input aria-label="Attribute key" placeholder="attribute_key" className="w-36" value={c.attributeKey ?? ''} onChange={(e) => onChange({ ...c, attributeKey: e.target.value.trim() })} />
        )
      ) : null}
      <Select
        aria-label="Operator"
        className="w-auto"
        value={c.operator}
        onChange={(e) => {
          const operator = e.target.value;
          const keepValue = kind === 'engagement' || kind === 'tag';
          onChange({ ...c, operator, value: keepValue ? c.value : defaultValue(kind, operator) });
        }}
      >
        {operators.map((op) => (
          <option key={op} value={op}>
            {operatorLabel(op, kind)}
          </option>
        ))}
      </Select>
      <ValueInput key={`${c.field}:${c.operator}:${LIST.includes(c.operator) ? JSON.stringify(c.value) : ''}`} c={c} kind={kind} options={options} onChange={(value) => onChange({ ...c, value })} />
      <Button variant="ghost" size="icon" aria-label="Remove condition" onClick={onRemove} className="ml-auto">
        <X />
      </Button>
    </li>
  );
}
