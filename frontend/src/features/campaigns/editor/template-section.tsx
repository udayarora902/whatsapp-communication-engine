'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { useFormContext } from 'react-hook-form';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { useAttributeDefinitions } from '@/features/contacts/api';
import { CUSTOMER_PATHS } from '../api';
import type { Template } from '../types';
import { mappingFor, type Values } from './form-model';
import { ErrorText, Step } from './step';

const FIXED = '__fixed';

function describeKey(key: string): string {
  if (key.startsWith('header.')) return `Header {{${key.slice(7)}}}`;
  if (key.startsWith('button.')) {
    const [, index, name] = key.split('.');
    return `Button ${Number(index) + 1} link {{${name}}}`;
  }
  return `Body {{${key}}}`;
}

export function TemplateSection({ templates, loading }: { templates: Template[]; loading: boolean }) {
  const { register, watch, setValue, getValues, formState } = useFormContext<Values>();
  const channelId = watch('channelId');
  const templateId = watch('templateId');
  const mapping = watch('mapping');
  const attributes = useAttributeDefinitions();
  const template = templates.find((t) => t.id === templateId);

  // The mapping rows follow the chosen template's placeholders, keeping values already entered.
  const wanted = template ? mappingFor(template, {}).map((m) => m.key).join('|') : '';
  useEffect(() => {
    if (!template) return;
    const current = getValues('mapping');
    if (current.map((m) => m.key).join('|') === wanted) return;
    const values = Object.fromEntries(current.map((m) => [m.key, m.value]));
    setValue('mapping', mappingFor(template, values), { shouldDirty: false });
  }, [template, wanted, getValues, setValue]);

  const paths = [
    ...CUSTOMER_PATHS.map(([key, label]) => [`{{customer.${key}}}`, label] as const),
    ...(attributes.data ?? []).map((a) => [`{{customer.${a.key}}}`, a.label] as const),
  ];
  const known = new Set<string>(paths.map(([p]) => p));

  return (
    <Step n={3} title="Message" hint="Only templates Meta has approved for this number can be sent to customers outside a conversation.">
      <Field
        label="Template"
        error={formState.errors.templateId?.message}
        hint={
          channelId && !loading && templates.length === 0 ? (
            <>
              No approved templates on this number. <Link className="text-spot underline" href="/settings/templates">Create one</Link>
            </>
          ) : undefined
        }
      >
        <Select {...register('templateId')} disabled={!channelId}>
          <option value="">{channelId ? (loading ? 'Loading templates' : 'Choose a template') : 'Choose a number first'}</option>
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.language}, {t.category.toLowerCase()})
            </option>
          ))}
        </Select>
      </Field>
      {template && mapping.length === 0 ? <p className="text-sm text-ink-soft">This template has no variables to fill.</p> : null}
      {mapping.length > 0 ? (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Fill each variable from the contact</legend>
          {mapping.map((m, i) => {
            const fixed = m.value !== '' && !known.has(m.value);
            const error = formState.errors.mapping?.[i]?.value?.message;
            return (
              <div key={m.key} className="grid items-start gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_minmax(0,1fr)]">
                <span className="pt-1.5 text-sm tabular-nums text-ink-soft">{describeKey(m.key)}</span>
                <div className="grid gap-1">
                  <Select
                    aria-label={`Source for ${describeKey(m.key)}`}
                    aria-invalid={error ? true : undefined}
                    value={fixed ? FIXED : m.value}
                    onChange={(e) => setValue(`mapping.${i}.value`, e.target.value === FIXED ? ' ' : e.target.value, { shouldDirty: true, shouldValidate: formState.isSubmitted })}
                  >
                    <option value="">Choose a field</option>
                    {paths.map(([path, label]) => (
                      <option key={path} value={path}>
                        {label} {path}
                      </option>
                    ))}
                    <option value={FIXED}>Fixed text</option>
                  </Select>
                  <ErrorText message={error} />
                </div>
                {fixed ? (
                  <Input
                    aria-label={`Fixed text for ${describeKey(m.key)}`}
                    value={m.value.trim() === '' ? '' : m.value}
                    maxLength={1000}
                    onChange={(e) => setValue(`mapping.${i}.value`, e.target.value || ' ', { shouldDirty: true })}
                    placeholder="Same for every contact"
                  />
                ) : null}
              </div>
            );
          })}
        </fieldset>
      ) : null}
    </Step>
  );
}
