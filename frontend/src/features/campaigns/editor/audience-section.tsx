'use client';

import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { useDebounced } from '@/hooks/use-debounced';
import { apiFetch } from '@/lib/api/client';
import { cn, formatNumber } from '@/lib/utils';
import { useContacts, useTags } from '@/features/contacts/api';
import type { Segment } from '@/features/contacts/segments/segments-page';
import { contactName, type Paginated } from '@/features/contacts/types';
import type { Values } from './form-model';
import { ErrorText, Step } from './step';

const TYPES = [
  ['segment', 'A segment'],
  ['tags', 'Contacts with tags'],
  ['contacts', 'Chosen contacts'],
] as const;

export function AudienceSection() {
  const { register, watch, setValue, formState } = useFormContext<Values>();
  const type = watch('audienceType');
  const tagIds = watch('tagIds');
  const tags = useTags();
  const segments = useQuery({
    queryKey: ['segments', 'all'],
    queryFn: () => apiFetch<Paginated<Segment>>('/segments?pageSize=200'),
    staleTime: 60_000,
  });
  const errors = formState.errors;

  return (
    <Step n={2} title="Audience" hint="Opted out and suppressed numbers are always left out when the campaign sends.">
      <div role="radiogroup" aria-label="Send to" className="flex flex-wrap gap-x-5 gap-y-2">
        {TYPES.map(([value, label]) => (
          <label key={value} className="flex items-center gap-2 text-sm">
            <input type="radio" value={value} className="size-4 accent-[var(--color-spot)]" {...register('audienceType')} />
            {label}
          </label>
        ))}
      </div>
      {type === 'segment' ? (
        <Field
          label="Segment"
          error={errors.segmentId?.message}
          hint={segments.data?.items.length === 0 ? <Link href="/contacts/segments/new" className="text-spot underline">Build a segment first</Link> : undefined}
        >
          <Select {...register('segmentId')}>
            <option value="">Choose a segment</option>
            {segments.data?.items.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.cachedCount !== null ? ` (${formatNumber(s.cachedCount)})` : ''}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {type === 'tags' ? (
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 text-sm font-medium">Contacts with any of these tags</legend>
          {tags.data?.length === 0 ? <p className="text-sm text-ink-muted">No tags yet. Tag contacts from their profile or during an import.</p> : null}
          <div className="flex flex-wrap gap-1.5">
            {tags.data?.map((t) => {
              const on = tagIds.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setValue('tagIds', on ? tagIds.filter((x) => x !== t.id) : [...tagIds, t.id], { shouldDirty: true, shouldValidate: formState.isSubmitted })}
                  className={cn('h-7 max-w-56 truncate rounded-control border px-2.5 text-sm', on ? 'border-spot bg-spot-tint text-spot-strong' : 'border-rule-strong bg-sheet text-ink-soft hover:border-ink-muted')}
                >
                  {t.name}
                  {t._count ? <span className="ml-1 tabular-nums text-ink-muted">{formatNumber(t._count.assignments)}</span> : null}
                </button>
              );
            })}
          </div>
          <ErrorText message={errors.tagIds?.message} />
        </fieldset>
      ) : null}
      {type === 'contacts' ? <ContactPicker /> : null}
    </Step>
  );
}

function ContactPicker() {
  const { watch, setValue, formState } = useFormContext<Values>();
  const ids = watch('contactIds');
  const [names, setNames] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim(), 300);
  const results = useContacts({ search: term, pageSize: 8 }, term.length >= 2);
  const toggle = (id: string, label: string) => {
    setNames((n) => ({ ...n, [id]: label }));
    setValue('contactIds', ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id], { shouldDirty: true, shouldValidate: formState.isSubmitted });
  };
  return (
    <div className="grid gap-2">
      <Field label="Find contacts" hint={`${formatNumber(ids.length)} chosen`}>
        <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, phone or email" />
      </Field>
      {term.length >= 2 ? (
        <ul className="max-h-56 divide-y divide-rule overflow-y-auto border-y border-rule" aria-label="Search results">
          {results.data?.items.length === 0 ? <li className="py-2 text-sm text-ink-muted">No contact matches.</li> : null}
          {results.data?.items.map((c) => (
            <li key={c.id}>
              <label className="flex items-center gap-2 px-1 py-1.5 text-sm">
                <input type="checkbox" className="size-4 accent-[var(--color-spot)]" checked={ids.includes(c.id)} onChange={() => toggle(c.id, contactName(c))} />
                <span className="run-in min-w-0 flex-1 truncate">{contactName(c)}</span>
                <span className="text-2xs tabular-nums text-ink-muted">{c.phoneE164}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : null}
      {ids.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Chosen contacts">
          {ids.slice(0, 50).map((id) => (
            <li key={id} className="inline-flex max-w-56 items-center gap-1 rounded-sm bg-paper-sunk px-1.5 text-2xs leading-5">
              <span className="truncate">{names[id] ?? 'Contact'}</span>
              <button type="button" aria-label={`Remove ${names[id] ?? 'contact'}`} onClick={() => toggle(id, names[id] ?? '')}>
                <X className="size-3" />
              </button>
            </li>
          ))}
          {ids.length > 50 ? <li className="text-2xs text-ink-muted">and {formatNumber(ids.length - 50)} more</li> : null}
        </ul>
      ) : null}
      <ErrorText message={formState.errors.contactIds?.message} />
    </div>
  );
}
