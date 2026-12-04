'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { describeError } from '@/lib/api/client';
import { useCreateWorkflow } from '../api';
import { starterDefinition } from '../graph';
import { humanize, TRIGGER_TYPES } from '../types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const schema = z
  .object({
    name: z.string().trim().min(1, 'Name the automation').max(120, 'At most 120 characters'),
    triggerType: z.enum(TRIGGER_TYPES),
    cron: z.string().trim(),
    segmentId: z.string().trim(),
  })
  .superRefine((v, ctx) => {
    if (v.triggerType !== 'scheduled') return;
    if (v.cron.split(/\s+/).length !== 5) ctx.addIssue({ code: 'custom', path: ['cron'], message: 'Use a five field cron expression, such as 0 10 * * 1' });
    if (!UUID.test(v.segmentId)) ctx.addIssue({ code: 'custom', path: ['segmentId'], message: 'Paste the id of the segment to message' });
  });
type Values = z.infer<typeof schema>;

// A new automation starts as trigger then end, the smallest definition the API accepts, and opens
// in the builder. The trigger cannot change later because saved versions must keep matching it.
export function NewAutomationDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const create = useCreateWorkflow();
  const [secret, setSecret] = useState<{ id: string; value: string } | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '', triggerType: 'message.received', cron: '', segmentId: '' } });
  const trigger = useWatch({ control: form.control, name: 'triggerType' });

  const submit = form.handleSubmit(async (v) => {
    const extra = v.triggerType === 'scheduled' ? { cron: v.cron, segmentId: v.segmentId } : {};
    try {
      const res = await create.mutateAsync({ name: v.name, triggerType: v.triggerType, triggerConfig: extra, definition: starterDefinition(v.triggerType, extra) });
      if (res.webhookSecret) setSecret({ id: res.workflow.id, value: res.webhookSecret });
      else router.push(`/automations/${res.workflow.id}`);
    } catch (error) {
      form.setError('root', { message: describeError(error) });
    }
  });

  if (secret) {
    return (
      <Dialog open onOpenChange={() => router.push(`/automations/${secret.id}`)} title="Copy the webhook secret" description="It is shown once. Sign webhook calls with it; rotate it from the API if it leaks.">
        <Input readOnly value={secret.value} aria-label="Webhook secret" onFocus={(e) => e.target.select()} className="font-mono" />
        <div className="flex justify-end">
          <Button variant="primary" onClick={() => router.push(`/automations/${secret.id}`)}>
            I have copied it
          </Button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="New automation" description="Pick what starts it. You add the steps in the builder next.">
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <Field label="Name" error={form.formState.errors.name?.message}>
          <Input autoFocus {...form.register('name')} placeholder="Reply to price questions" />
        </Field>
        <Field label="Starts when" error={form.formState.errors.triggerType?.message}>
          <Select {...form.register('triggerType')}>
            {TRIGGER_TYPES.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </Select>
        </Field>
        {trigger === 'scheduled' ? (
          <>
            <Field label="Schedule (cron)" error={form.formState.errors.cron?.message} hint="Minute, hour, day, month, weekday in the workspace timezone.">
              <Input {...form.register('cron')} placeholder="0 10 * * 1" />
            </Field>
            <Field label="Segment id" error={form.formState.errors.segmentId?.message}>
              <Input {...form.register('segmentId')} />
            </Field>
          </>
        ) : null}
        {form.formState.errors.root ? (
          <p role="alert" className="text-sm font-medium text-critical">
            {form.formState.errors.root.message}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="submit" variant="primary" loading={form.formState.isSubmitting}>
            Create and open
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
