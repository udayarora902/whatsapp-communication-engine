'use client';

import { Plus, X } from 'lucide-react';
import { useFieldArray, useFormContext } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import type { Template } from '../types';
import { VARIANT_KEYS, WINNER_METRICS, type Values } from './form-model';
import { ErrorText, Step } from './step';

export function AbSection({ templates }: { templates: Template[] }) {
  const { register, watch, setValue, formState } = useFormContext<Values>();
  const { fields, append, remove } = useFieldArray<Values, 'variants'>({ name: 'variants' });
  const enabled = watch('abEnabled');
  const variants = watch('variants');
  const total = variants.reduce((sum, v) => sum + (Number.isFinite(v.weight) ? v.weight : 0), 0);
  const errors = formState.errors;
  // Shown once validation has flagged the variants, but worded from the live total: the resolver's
  // array level error is not cleared when one weight field revalidates, so it would go stale.
  const weightError = errors.variants && total !== 100 ? `Weights must add up to 100. They add up to ${total}.` : undefined;
  const nextKey = VARIANT_KEYS.find((k) => !variants.some((v) => v.key === k));

  return (
    <Step
      n={5}
      title="A/B test"
      hint="Send variants to a share of the audience, wait, then send the best one to everyone else."
      aside={
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={enabled} onCheckedChange={(on) => setValue('abEnabled', on, { shouldDirty: true })} aria-label="Run an A/B test" />
          Run an A/B test
        </label>
      }
    >
      {enabled ? (
        <div className="grid gap-4">
          <div className="grid gap-2" role="group" aria-label="Variants">
            {fields.map((f, i) => (
              <div key={f.id} className="grid items-start gap-2 sm:grid-cols-[2rem_minmax(0,1fr)_minmax(0,1.4fr)_6rem_2rem]">
                <span className="run-in pt-1.5 text-lg text-ink-muted">{variants[i]?.key}</span>
                <Field label="Name" error={errors.variants?.[i]?.name?.message}>
                  <Input maxLength={80} {...register(`variants.${i}.name`)} />
                </Field>
                <Field label="Template" error={errors.variants?.[i]?.templateId?.message}>
                  <Select {...register(`variants.${i}.templateId`)}>
                    <option value="">Choose a template</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.language})
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Weight %" error={errors.variants?.[i]?.weight?.message}>
                  <Input type="number" min={1} max={100} inputMode="numeric" {...register(`variants.${i}.weight`, { valueAsNumber: true })} />
                </Field>
                <Button variant="ghost" size="icon" className="mt-6" aria-label={`Remove variant ${variants[i]?.key}`} disabled={fields.length <= 2} onClick={() => remove(i)}>
                  <X />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-2">
              <Button size="sm" variant="ghost" disabled={!nextKey} onClick={() => nextKey && append({ key: nextKey, name: `Variant ${nextKey}`, templateId: '', weight: 0 })}>
                <Plus /> Add variant
              </Button>
              <span className={cn('text-sm tabular-nums', total === 100 ? 'text-ink-soft' : 'font-semibold text-critical')} aria-live="polite">
                Total {total}% of 100%
              </span>
            </div>
            <ErrorText message={weightError} />
            <p className="text-2xs text-ink-muted">Variants use the variable mapping above, so pick templates with the same variables.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Test share %" hint="5 to 50% of the audience" error={errors.testAudiencePercent?.message}>
              <Input type="number" min={5} max={50} {...register('testAudiencePercent', { valueAsNumber: true })} />
            </Field>
            <Field label="Pick the winner by">
              <Select {...register('winnerMetric')}>
                {WINNER_METRICS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Decide after (minutes)" hint="15 to 2880" error={errors.decideAfterMinutes?.message}>
              <Input type="number" min={15} max={2880} {...register('decideAfterMinutes', { valueAsNumber: true })} />
            </Field>
            <label className="flex items-center gap-2 self-center pt-4 text-sm">
              <Switch checked={watch('autoSendWinner')} onCheckedChange={(on) => setValue('autoSendWinner', on, { shouldDirty: true })} aria-label="Send the winner automatically" />
              Send the winner automatically
            </label>
          </div>
        </div>
      ) : (
        <p className="text-sm text-ink-muted">Off. Everyone in the audience gets the template above.</p>
      )}
    </Step>
  );
}
