'use client';

import { useFormContext } from 'react-hook-form';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { DEFAULT_TZ, isPast, zonedToUtc, type Values } from './form-model';
import { Step } from './step';

const COMMON_TZ = [DEFAULT_TZ, 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'UTC'];

function allTimezones(): string[] {
  try {
    const list = (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
    return [...new Set([...COMMON_TZ, ...list])];
  } catch {
    return COMMON_TZ;
  }
}
const TIMEZONES = allTimezones();

function Toggle({ name, label, hint }: { name: 'trackLinks' | 'requiresApproval'; label: string; hint: string }) {
  const { watch, setValue } = useFormContext<Values>();
  return (
    <label className="flex items-start gap-3 text-sm">
      <Switch className="mt-0.5" checked={watch(name)} onCheckedChange={(on) => setValue(name, on, { shouldDirty: true })} aria-label={label} />
      <span className="grid gap-0.5">
        <span className="font-medium">{label}</span>
        <span className="text-2xs text-ink-muted">{hint}</span>
      </span>
    </label>
  );
}

export function DeliverySection() {
  const { register, watch, formState } = useFormContext<Values>();
  const scheduledAt = watch('scheduledAt');
  const timezone = watch('timezone');
  const instant = scheduledAt ? zonedToUtc(scheduledAt, timezone) : null;
  const past = isPast(instant);
  const local = instant
    ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(instant))
    : null;

  return (
    <>
      <Step n={6} title="Tracking and pace">
        <div className="grid gap-4 sm:grid-cols-2">
          <Toggle name="trackLinks" label="Track link clicks" hint="Links are shortened so clicks and revenue can be credited to this campaign." />
          <Toggle name="requiresApproval" label="Needs approval before sending" hint="Someone with approval rights must approve it before it can send." />
          <Field label="Messages per second" hint="1 to 80. Lower it for new numbers to protect quality." error={formState.errors.throttlePerSecond?.message}>
            <Input type="number" min={1} max={80} inputMode="numeric" {...register('throttlePerSecond', { valueAsNumber: true })} className="w-28" />
          </Field>
        </div>
      </Step>
      <Step n={7} title="Schedule" hint="Leave the time empty to send when you press Start.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Send at" error={past ? 'This time has already passed' : undefined} hint={local && !past ? `${local} in your browser's time` : undefined}>
            <Input type="datetime-local" {...register('scheduledAt')} />
          </Field>
          <Field label="Timezone">
            <Select {...register('timezone')}>
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz.replace(/_/g, ' ')}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Step>
    </>
  );
}
