'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { ApiError, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { useChannels, useInstallTemplate } from '../api';
import type { TemplateInputSpec, WorkflowTemplate } from '../types';
import { inputLabel } from './template-library';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Mirrors backend template-inputs.ts so bad values are caught before the install request.
function inputSchema(spec: TemplateInputSpec) {
  const label = inputLabel(spec.key);
  return z.string().trim().superRefine((v, ctx) => {
    if (!v) {
      if (spec.required && spec.default === undefined) ctx.addIssue({ code: 'custom', message: `${label} is required` });
      return;
    }
    if (spec.type === 'uuid' && !UUID.test(v)) ctx.addIssue({ code: 'custom', message: `Choose a valid ${label.toLowerCase()}` });
    if (spec.type === 'cron' && v.split(/\s+/).length !== 5) ctx.addIssue({ code: 'custom', message: 'Use a five field cron expression' });
    if (spec.type === 'integer' || spec.type === 'number') {
      const n = Number(v);
      const range = `between ${spec.min ?? 'any'} and ${spec.max ?? 'any'}`;
      if (!Number.isFinite(n) || (spec.type === 'integer' && !Number.isInteger(n))) ctx.addIssue({ code: 'custom', message: `Enter a whole number ${range}` });
      else if ((spec.min !== undefined && n < spec.min) || (spec.max !== undefined && n > spec.max)) ctx.addIssue({ code: 'custom', message: `Enter a number ${range}` });
    }
    if (spec.type === 'string' && v.length > 512) ctx.addIssue({ code: 'custom', message: 'At most 512 characters' });
  });
}

export function InstallTemplateDialog({ template, onClose }: { template: WorkflowTemplate; onClose: () => void }) {
  const router = useRouter();
  const { can } = useAuth();
  const install = useInstallTemplate();
  const needsChannel = template.inputs.some((i) => i.key === 'channelId');
  const channels = useChannels(needsChannel && can('channels:read'));
  const schema = useMemo(
    () => z.object({ name: z.string().trim().max(120, 'At most 120 characters'), inputs: z.object(Object.fromEntries(template.inputs.map((i) => [i.key, inputSchema(i)]))) }),
    [template],
  );
  type Values = z.infer<typeof schema>;
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: template.name, inputs: Object.fromEntries(template.inputs.map((i) => [i.key, i.default === undefined ? '' : String(i.default)])) },
  });
  const errors = form.formState.errors.inputs as Record<string, { message?: string } | undefined> | undefined;

  const submit = form.handleSubmit(async (values) => {
    const inputs = Object.fromEntries(Object.entries(values.inputs).filter(([, v]) => v !== ''));
    try {
      const workflow = await install.mutateAsync({ key: template.key, name: values.name || undefined, inputs });
      router.push(`/automations/${workflow.id}`);
    } catch (error) {
      const details = error instanceof ApiError ? (error.details as { errors?: string[] } | undefined) : undefined;
      form.setError('root', { message: details?.errors?.join('. ') || describeError(error) });
    }
  });

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Use ${template.name}`}
      description="Creates a draft automation. Nothing runs until you publish it."
    >
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <Field label="Automation name" error={form.formState.errors.name?.message}>
          <Input {...form.register('name')} />
        </Field>
        {template.inputs.map((spec) => {
          const reg = form.register(`inputs.${spec.key}` as `inputs.${string}`);
          const error = errors?.[spec.key]?.message;
          if (spec.key === 'channelId' && (channels.data || channels.isLoading)) {
            return (
              <Field key={spec.key} label={inputLabel(spec.key)} hint={channels.data?.length === 0 ? 'Connect a WhatsApp number in Settings first.' : spec.description} error={error}>
                <Select {...reg} disabled={!channels.data}>
                  <option value="">{channels.data ? 'Choose a number' : 'Loading numbers'}</option>
                  {(channels.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            );
          }
          return (
            <Field key={spec.key} label={`${inputLabel(spec.key)}${spec.required ? '' : ' (optional)'}`} hint={spec.description} error={error}>
              <Input {...reg} inputMode={spec.type === 'integer' || spec.type === 'number' ? 'numeric' : undefined} />
            </Field>
          );
        })}
        {template.messageTemplates.length > 0 ? (
          <p className="text-2xs text-ink-muted">
            Message templates receive: {template.messageTemplates.map((m) => `${inputLabel(m.input).toLowerCase()} (${m.variables.join(', ') || 'no variables'})`).join('; ')}.
          </p>
        ) : null}
        {form.formState.errors.root ? (
          <p role="alert" className="text-sm font-medium text-critical">
            {form.formState.errors.root.message}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={form.formState.isSubmitting}>
            Create draft
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
