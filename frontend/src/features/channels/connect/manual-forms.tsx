'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useCreateChannel } from '../api';
import { FormError } from '../shared';

const digits = (label: string) => z.string().trim().regex(/^\d{5,32}$/, `${label} is 5 to 32 digits`);

const metaSchema = z.object({
  name: z.string().trim().min(1, 'Name the channel').max(120),
  wabaId: digits('WhatsApp Business Account id'),
  phoneNumberId: digits('Phone number id'),
  accessToken: z.string().trim().min(20, 'Paste the full access token').max(1024),
  displayPhoneNumber: z.string().trim().max(32).optional(),
});

export function ManualMetaForm() {
  const router = useRouter();
  const create = useCreateChannel<z.infer<typeof metaSchema>>('/meta-cloud');
  const form = useForm<z.infer<typeof metaSchema>>({ resolver: zodResolver(metaSchema), defaultValues: { name: '', wabaId: '', phoneNumberId: '', accessToken: '', displayPhoneNumber: '' } });
  const { errors } = form.formState;
  return (
    <form
      noValidate
      className="grid max-w-xl gap-3"
      onSubmit={form.handleSubmit((values) =>
        create.mutate(
          { ...values, displayPhoneNumber: values.displayPhoneNumber || undefined },
          { onSuccess: (c) => router.push(`/settings/channels/${c.id}`) },
        ),
      )}
    >
      <Field label="Channel name" error={errors.name?.message}>
        <Input {...form.register('name')} placeholder="Kesar Naturals support" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="WhatsApp Business Account id" error={errors.wabaId?.message}>
          <Input inputMode="numeric" {...form.register('wabaId')} />
        </Field>
        <Field label="Phone number id" error={errors.phoneNumberId?.message}>
          <Input inputMode="numeric" {...form.register('phoneNumberId')} />
        </Field>
      </div>
      <Field label="Permanent access token" hint="A system user token with whatsapp_business_messaging and whatsapp_business_management. Stored encrypted and never shown again." error={errors.accessToken?.message}>
        <Input type="password" autoComplete="off" {...form.register('accessToken')} />
      </Field>
      <Field label="Display phone number (optional)" error={errors.displayPhoneNumber?.message}>
        <Input inputMode="tel" {...form.register('displayPhoneNumber')} placeholder="+91 98765 43210" />
      </Field>
      <FormError error={create.error} />
      <div>
        <Button type="submit" loading={create.isPending}>Connect number</Button>
      </div>
    </form>
  );
}

const mockSchema = z.object({
  name: z.string().trim().min(1, 'Name the channel').max(120),
  displayPhoneNumber: z.string().trim().regex(/^\+?[\d\s-]{6,20}$/, 'Enter a phone number with at least six digits'),
});

export function MockChannelForm() {
  const router = useRouter();
  const create = useCreateChannel<z.infer<typeof mockSchema>>('/mock');
  const form = useForm<z.infer<typeof mockSchema>>({ resolver: zodResolver(mockSchema), defaultValues: { name: 'Test number', displayPhoneNumber: '+91 90000 00000' } });
  const { errors } = form.formState;
  return (
    <form
      noValidate
      className="grid max-w-xl gap-3"
      onSubmit={form.handleSubmit((values) => create.mutate(values, { onSuccess: (c) => router.push(`/settings/channels/${c.id}`) }))}
    >
      <p className="text-sm text-ink-soft">A mock channel accepts sends without contacting Meta and approves templates instantly. The API refuses it in production.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Mock channel name" error={errors.name?.message}>
          <Input {...form.register('name')} />
        </Field>
        <Field label="Mock phone number" error={errors.displayPhoneNumber?.message}>
          <Input inputMode="tel" {...form.register('displayPhoneNumber')} />
        </Field>
      </div>
      <FormError error={create.error} />
      <div>
        <Button type="submit" loading={create.isPending}>Create mock channel</Button>
      </div>
    </form>
  );
}
