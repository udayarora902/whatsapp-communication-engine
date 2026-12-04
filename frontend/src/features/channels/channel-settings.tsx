'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useChannelAction, type Channel } from './api';
import { FormError } from './shared';

const settingsSchema = z.object({
  name: z.string().trim().min(1, 'Name the channel').max(120),
  throttlePerSecond: z.coerce.number<number>().int('Use a whole number').min(1, 'At least 1 per second').max(1000, 'At most 1000 per second'),
});

export function ChannelSettingsForm({ channel, disabled }: { channel: Channel; disabled: boolean }) {
  const update = useChannelAction<{ name: string; settings: { throttlePerSecond: number } }>(channel.id, '', 'PATCH');
  const form = useForm<z.infer<typeof settingsSchema>>({
    resolver: zodResolver(settingsSchema),
    defaultValues: { name: channel.name, throttlePerSecond: channel.settings.throttlePerSecond ?? 20 },
  });
  const { errors, isDirty } = form.formState;
  return (
    <form
      noValidate
      className="grid max-w-md gap-3"
      onSubmit={form.handleSubmit((v) =>
        update.mutate(
          { name: v.name, settings: { throttlePerSecond: v.throttlePerSecond } },
          { onSuccess: (c) => { form.reset({ name: c.name, throttlePerSecond: c.settings.throttlePerSecond ?? v.throttlePerSecond }); toast.success('Channel settings saved'); } },
        ),
      )}
    >
      <Field label="Channel name" error={errors.name?.message}>
        <Input disabled={disabled} {...form.register('name')} />
      </Field>
      <Field label="Send rate (messages per second)" hint="Campaign sends from this number are paced to this rate. Meta allows up to 80 per second on most numbers." error={errors.throttlePerSecond?.message}>
        <Input type="number" inputMode="numeric" min={1} max={1000} disabled={disabled} {...form.register('throttlePerSecond')} />
      </Field>
      <FormError error={update.error} />
      {!disabled ? (
        <div>
          <Button type="submit" disabled={!isDirty} loading={update.isPending}>Save settings</Button>
        </div>
      ) : null}
    </form>
  );
}

export function RotateCredentialsForm({ channel }: { channel: Channel }) {
  const rotate = useChannelAction<{ accessToken: string }>(channel.id, '/credentials/rotate');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      noValidate
      className="grid max-w-md gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (token.trim().length < 20) return setError('Paste the full access token');
        setError(null);
        rotate.mutate({ accessToken: token.trim() }, { onSuccess: () => { setToken(''); toast.success('Token replaced and checked with Meta'); } });
      }}
    >
      <Field label="New access token" hint="Replaces the stored token, then runs a health check. The old token stops being used immediately." error={error ?? undefined}>
        <Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
      </Field>
      <FormError error={rotate.error} />
      <div>
        <Button type="submit" loading={rotate.isPending}>Replace token</Button>
      </div>
    </form>
  );
}
