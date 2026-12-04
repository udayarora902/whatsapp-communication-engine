'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { apiFetch, describeError } from '@/lib/api/client';
import { contactKeys, fieldErrors } from '../api';
import { SectionHead } from '../shared';
import type { AttributeDefinition, ContactDetail } from '../types';
import { attributesSchema, attributeToText, textToAttribute } from './attribute-schema';

const CORE = [
  ['fullName', 'Name', 240],
  ['phone', 'Phone', 32],
  ['email', 'Email', 254],
  ['city', 'City', 120],
  ['country', 'Country code', 2],
  ['externalId', 'External id', 120],
] as const;

function buildSchema(defs: AttributeDefinition[]) {
  return z.object({
    fullName: z.string().trim().max(240),
    phone: z.string().trim().min(1, 'Enter a phone number').max(32),
    email: z.union([z.literal(''), z.string().trim().email('Enter a valid email')]),
    city: z.string().trim().max(120),
    country: z.union([z.literal(''), z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Two letters, such as IN')]),
    externalId: z.string().trim().max(120),
    attributes: attributesSchema(defs),
  });
}
type Values = z.infer<ReturnType<typeof buildSchema>>;

export function ProfileForm({ contact, definitions, canWrite }: { contact: ContactDetail; definitions: AttributeDefinition[]; canWrite: boolean }) {
  const queryClient = useQueryClient();
  const schema = useMemo(() => buildSchema(definitions), [definitions]);
  const defaults: Values = {
    fullName: contact.fullName ?? '',
    phone: contact.phoneE164,
    email: contact.email ?? '',
    city: contact.city ?? '',
    country: contact.country ?? '',
    externalId: contact.externalId ?? '',
    attributes: Object.fromEntries(definitions.map((d) => [d.key, attributeToText(d, contact.attributes?.[d.key])])),
  };
  const form = useForm<Values>({ resolver: zodResolver(schema), values: defaults, resetOptions: { keepDirtyValues: true } });
  const { errors, isDirty } = form.formState;

  const save = useMutation({
    mutationFn: (v: Values) => {
      const attributes: Record<string, unknown> = {};
      for (const d of definitions) {
        const before = attributeToText(d, contact.attributes?.[d.key]);
        if (v.attributes[d.key] !== before) attributes[d.key] = textToAttribute(d, v.attributes[d.key] ?? '');
      }
      return apiFetch<ContactDetail>(`/contacts/${contact.id}`, {
        method: 'PATCH',
        json: {
          fullName: v.fullName || undefined,
          phone: v.phone !== contact.phoneE164 ? v.phone : undefined,
          email: v.email || undefined,
          city: v.city || undefined,
          country: v.country || undefined,
          externalId: v.externalId || undefined,
          attributes: Object.keys(attributes).length > 0 ? attributes : undefined,
        },
      });
    },
    onSuccess: () => {
      toast.success('Profile saved');
      void queryClient.invalidateQueries({ queryKey: contactKeys.detail(contact.id) });
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
    },
    onError: (error) => {
      const byField = fieldErrors(error);
      const keys = Object.keys(byField);
      for (const key of keys) form.setError(key as FieldPath<Values>, { message: byField[key] });
      if (keys.length === 0) form.setError('root', { message: describeError(error) });
    },
  });

  const others = Object.entries(contact.attributes ?? {}).filter(([k]) => !definitions.some((d) => d.key === k));

  return (
    <form noValidate onSubmit={form.handleSubmit((v) => save.mutate(v))} className="grid gap-3" aria-labelledby="profile-head">
      <SectionHead id="profile-head" title="Profile" />
      <fieldset disabled={!canWrite} className="grid gap-3 sm:grid-cols-2">
        {CORE.map(([name, label, max]) => (
          <Field key={name} label={label} error={errors[name]?.message}>
            <Input maxLength={max} {...form.register(name)} />
          </Field>
        ))}
        {definitions.map((d) => {
          const reg = form.register(`attributes.${d.key}`);
          const error = errors.attributes?.[d.key]?.message;
          const label = d.isRequired ? `${d.label} (required)` : d.label;
          return (
            <Field key={d.id} label={label} error={error} className={d.type === 'JSON' ? 'sm:col-span-2' : undefined}>
              {d.type === 'ENUM' ? (
                <Select {...reg}>
                  <option value="">Not set</option>
                  {(d.options ?? []).map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </Select>
              ) : d.type === 'BOOLEAN' ? (
                <Select {...reg}>
                  <option value="">Not set</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </Select>
              ) : d.type === 'JSON' ? (
                <Textarea className="font-mono text-2xs" {...reg} />
              ) : (
                <Input type={d.type === 'DATE' ? 'date' : 'text'} inputMode={d.type === 'NUMBER' ? 'decimal' : undefined} {...reg} />
              )}
            </Field>
          );
        })}
      </fieldset>
      {others.length > 0 ? (
        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(8rem,auto)_1fr]">
          {others.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="truncate text-ink-muted">{k}</dt>
              <dd className="break-words">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {errors.root ? (
        <p role="alert" className="text-sm text-critical">
          {errors.root.message}
        </p>
      ) : null}
      {canWrite ? (
        <div className="flex gap-2">
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!isDirty}>
            Save profile
          </Button>
          {isDirty ? (
            <Button onClick={() => form.reset(defaults)} disabled={save.isPending}>
              Discard changes
            </Button>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
