'use client';

import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useFieldArray, useFormContext, useWatch, type FieldError } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { apiFetch } from '@/lib/api/client';
import type { Paginated } from '../shared';
import { BUTTON_LABEL, emptyButton, LIMITS, type ButtonType, type ButtonValues, type TemplateValues } from './model';

type ButtonsPath = 'buttons' | `cards.${number}.buttons`;
type ButtonErrors = Partial<Record<keyof ButtonValues, FieldError>>;

interface FlowOption {
  id: string;
  name: string;
  metaFlowId: string | null;
  status: string;
}

function usePublishedFlows(channelId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['flows', { channelId, status: 'PUBLISHED' }],
    queryFn: () => apiFetch<Paginated<FlowOption>>(`/whatsapp-flows?channelId=${channelId}&status=PUBLISHED&pageSize=100`),
    enabled: enabled && !!channelId,
  });
}

export function ButtonsEditor({ name, allowed, max }: { name: ButtonsPath; allowed: readonly ButtonType[]; max: number }) {
  const { control, register, formState, getFieldState } = useFormContext<TemplateValues>();
  const { fields, append, remove } = useFieldArray({ control, name: name as 'buttons' });
  const values = (useWatch({ control, name: name as 'buttons' }) ?? []) as ButtonValues[];
  const channelId = useWatch({ control, name: 'channelId' });
  const flows = usePublishedFlows(channelId, values.some((b) => b.type === 'FLOW'));
  const listState = getFieldState(name as 'buttons', formState).error as (FieldError & { root?: FieldError }) | undefined;
  const listError = listState?.message ?? listState?.root?.message;

  return (
    <div className="grid gap-3">
      {fields.map((field, i) => {
        const b = values[i] ?? emptyButton('QUICK_REPLY');
        const err = (getFieldState(`${name}.${i}` as 'buttons.0', formState).error ?? {}) as ButtonErrors;
        const at = (key: keyof ButtonValues) => `${name}.${i}.${key}` as `buttons.0.${keyof ButtonValues}`;
        return (
          <fieldset key={field.id} className="grid gap-2 border-t border-rule pt-3">
            <div className="flex items-center justify-between gap-2">
              <legend className="label-caps">Button {i + 1}: {BUTTON_LABEL[b.type]}</legend>
              <Button variant="ghost" size="icon" aria-label={`Remove button ${i + 1}`} onClick={() => remove(i)}>
                <Trash2 />
              </Button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {b.type !== 'COPY_CODE' ? (
                <Field label="Button text" hint={`${b.text.length} / ${LIMITS.buttonText}`} error={err.text?.message}>
                  <Input {...register(at('text'))} />
                </Field>
              ) : null}
              {b.type === 'URL' ? (
                <>
                  <Field label="Website URL" hint="Add {{1}} at the end for a per customer path" error={err.url?.message}>
                    <Input type="url" {...register(at('url'))} placeholder="https://shop.example.com/{{1}}" />
                  </Field>
                  {b.url.includes('{{1}}') ? (
                    <Field label="Example for {{1}}" error={err.urlSample?.message}>
                      <Input {...register(at('urlSample'))} placeholder="order/1042" />
                    </Field>
                  ) : null}
                </>
              ) : null}
              {b.type === 'PHONE_NUMBER' ? (
                <Field label="Phone number" error={err.phone?.message}>
                  <Input type="tel" {...register(at('phone'))} placeholder="+919876543210" />
                </Field>
              ) : null}
              {b.type === 'COPY_CODE' ? (
                <Field label="Example offer code" hint={`At most ${LIMITS.copyCode} characters`} error={err.code?.message}>
                  <Input {...register(at('code'))} placeholder="DIWALI20" />
                </Field>
              ) : null}
              {b.type === 'FLOW' ? (
                <Field label="Published flow" hint={flows.data?.items.length === 0 ? 'Publish a flow for this number first.' : undefined} error={err.flowId?.message}>
                  <Select {...register(at('flowId'))}>
                    <option value="">Choose a flow</option>
                    {(flows.data?.items ?? []).filter((f) => f.metaFlowId).map((f) => (
                      <option key={f.id} value={f.metaFlowId ?? ''}>{f.name}</option>
                    ))}
                  </Select>
                </Field>
              ) : null}
            </div>
          </fieldset>
        );
      })}
      {listError ? <p role="alert" className="text-2xs font-medium text-critical">{listError}</p> : null}
      {fields.length < max ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-ink-soft">Add</span>
          {allowed.map((t) => (
            <Button key={t} size="sm" onClick={() => append(emptyButton(t))}>
              {BUTTON_LABEL[t]}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
