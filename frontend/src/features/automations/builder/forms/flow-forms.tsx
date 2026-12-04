'use client';

import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/input';
import { formatDuration } from '../../node-catalog';
import { humanize, WAITABLE_EVENTS } from '../../types';
import { CheckInput, ListInput, NumberInput, SelectInput, TextInput, type FormProps } from './fields';

export function TriggerForm({ config, set, errors }: FormProps) {
  return (
    <div className="grid gap-3">
      <p className="text-sm text-ink-soft">
        Starts on <strong className="font-semibold text-ink">{humanize(String(config.type ?? ''))}</strong>. The trigger is fixed when the
        automation is created; duplicate it from a template or create a new automation to use a different one.
      </p>
      {config.type === 'scheduled' ? (
        <>
          <TextInput label="Schedule (cron)" value={config.cron} onChange={(v) => set({ cron: v })} error={errors.cron} hint="Five fields, for example 0 10 * * 1 for Mondays at 10:00." />
          <TextInput label="Segment id" value={config.segmentId} onChange={(v) => set({ segmentId: v })} error={errors.segmentId} />
        </>
      ) : null}
    </div>
  );
}

export function BranchForm({ config, set, errors }: FormProps) {
  return (
    <div className="grid gap-3">
      <TextInput label="Value to branch on" value={config.expression} onChange={(v) => set({ expression: v })} error={errors.expression} hint="A dotted path such as reply.id or event.payload.status." />
      <ListInput label="Cases" value={config.cases} onChange={(v) => set({ cases: v })} error={errors.cases} hint="One value per line. Each gets its own path; anything else takes default." />
    </div>
  );
}

type WaitMode = 'durationSeconds' | 'untilTime' | 'untilEvent';
const UNITS = [
  { value: '60', label: 'minutes' },
  { value: '3600', label: 'hours' },
  { value: '86400', label: 'days' },
];

function unitFor(seconds: number): number {
  if (seconds % 86400 === 0) return 86400;
  if (seconds % 3600 === 0) return 3600;
  return 60;
}

function DurationInput({ label, seconds, onChange, error }: { label: string; seconds: number | undefined; onChange: (s: number | undefined) => void; error?: string }) {
  const unit = seconds ? unitFor(seconds) : 3600;
  const amount = seconds ? seconds / unit : undefined;
  return (
    <div className="grid grid-cols-[1fr_8rem] items-end gap-2">
      <NumberInput label={label} value={amount} onChange={(v) => onChange(v === undefined ? undefined : Math.round(v * unit))} error={error} step={1} />
      <Field label="Unit">
        <Select value={String(unit)} onChange={(e) => onChange(amount === undefined ? undefined : Math.round(amount * Number(e.target.value)))}>
          {UNITS.map((u) => (
            <option key={u.value} value={u.value}>
              {u.label}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

export function WaitForm({ config, set, errors }: FormProps) {
  const mode: WaitMode = config.untilTime !== undefined ? 'untilTime' : config.untilEvent !== undefined ? 'untilEvent' : 'durationSeconds';
  const switchMode = (m: WaitMode) =>
    set({
      durationSeconds: m === 'durationSeconds' ? 3600 : undefined,
      untilTime: m === 'untilTime' ? '09:00' : undefined,
      timezone: m === 'untilTime' ? 'Asia/Kolkata' : undefined,
      untilEvent: m === 'untilEvent' ? { event: 'message.received', timeoutSeconds: 86400 } : undefined,
    });
  const until = (config.untilEvent ?? {}) as { event?: string; timeoutSeconds?: number };
  return (
    <div className="grid gap-3">
      <SelectInput
        label="Wait"
        value={mode}
        onChange={(v) => switchMode(v as WaitMode)}
        error={errors.mode}
        options={[
          { value: 'durationSeconds', label: 'For a length of time' },
          { value: 'untilTime', label: 'Until a time of day' },
          { value: 'untilEvent', label: 'Until something happens' },
        ]}
      />
      {mode === 'durationSeconds' ? (
        <DurationInput label="Wait for" seconds={config.durationSeconds as number | undefined} onChange={(v) => set({ durationSeconds: v })} error={errors.durationSeconds} />
      ) : null}
      {mode === 'untilTime' ? (
        <>
          <TextInput label="Time (24 hour)" value={config.untilTime} onChange={(v) => set({ untilTime: v })} error={errors.untilTime} placeholder="09:30" />
          <TextInput label="Timezone" value={config.timezone} onChange={(v) => set({ timezone: v || undefined })} error={errors.timezone} placeholder="Asia/Kolkata" />
        </>
      ) : null}
      {mode === 'untilEvent' ? (
        <>
          <SelectInput
            label="Event"
            value={until.event}
            onChange={(v) => set({ untilEvent: { ...until, event: v } })}
            error={errors['untilEvent.event']}
            options={WAITABLE_EVENTS.map((e) => ({ value: e, label: humanize(e) }))}
          />
          <DurationInput
            label="Give up after"
            seconds={until.timeoutSeconds}
            onChange={(v) => set({ untilEvent: { ...until, timeoutSeconds: v } })}
            error={errors['untilEvent.timeoutSeconds']}
          />
        </>
      ) : null}
    </div>
  );
}

export function WaitForReplyForm({ config, set, errors }: FormProps) {
  const seconds = typeof config.timeoutSeconds === 'number' ? config.timeoutSeconds : undefined;
  return (
    <div className="grid gap-3">
      <ListInput label="Reply ids to wait for" value={config.replyIds} onChange={(v) => set({ replyIds: v })} error={errors.replyIds} hint="Button or quick reply payloads, one per line. The tapped reply lands in reply.id." />
      <DurationInput label="Time out after" seconds={seconds} onChange={(v) => set({ timeoutSeconds: v })} error={errors.timeoutSeconds} />
      {seconds ? <p className="text-2xs text-ink-muted">No reply within {formatDuration(seconds)} takes the timeout path.</p> : null}
      <CheckInput
        label="Only count replies to the latest message"
        checked={config.matchRepliedMessage !== false}
        onChange={(v) => set({ matchRepliedMessage: v ? undefined : false })}
        hint="Keeps two flows for the same customer from taking each other's replies."
      />
    </div>
  );
}
