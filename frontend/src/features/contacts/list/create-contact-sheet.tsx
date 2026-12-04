'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { ApiError, apiFetch, describeError } from '@/lib/api/client';
import { contactKeys } from '../api';
import { OPT_IN_LABELS, OPT_IN_STATUSES, type Contact } from '../types';

const schema = z.object({
  phone: z
    .string()
    .trim()
    .min(1, 'Enter a phone number')
    .max(32, 'Too long for a phone number')
    .regex(/^\+?[\d\s().-]{6,}$/, 'Use digits, with the country code for numbers outside India'),
  fullName: z.string().trim().max(240, 'Keep the name under 240 characters'),
  email: z.union([z.literal(''), z.string().trim().email('Enter a valid email')]),
  optInStatus: z.enum(['UNKNOWN', 'OPTED_IN', 'OPTED_OUT']),
});
type Values = z.infer<typeof schema>;

export function CreateContactSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const [existingId, setExistingId] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { phone: '', fullName: '', email: '', optInStatus: 'UNKNOWN' },
  });
  const { errors } = form.formState;

  const create = useMutation({
    mutationFn: (v: Values) =>
      apiFetch<Contact>('/contacts', {
        method: 'POST',
        json: { phone: v.phone, fullName: v.fullName || undefined, email: v.email || undefined, optInStatus: v.optInStatus },
      }),
    onSuccess: (contact) => {
      toast.success(`Added ${contact.fullName || contact.phoneE164}`);
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
      form.reset();
      onOpenChange(false);
    },
    onError: (error) => {
      // Server side rules (duplicates, unparseable numbers) land next to the field they concern.
      if (error instanceof ApiError && error.code === 'CONTACT_EXISTS') {
        const details = error.details as { field?: string; contactId?: string };
        setExistingId(details.contactId ?? null);
        form.setError(details.field === 'externalId' ? 'fullName' : 'phone', { message: error.message });
        return;
      }
      if (error instanceof ApiError && /phone/i.test(error.message)) {
        form.setError('phone', { message: error.message });
        return;
      }
      form.setError('root', { message: describeError(error) });
    },
  });

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          form.reset();
          setExistingId(null);
        }
        onOpenChange(next);
      }}
      title="New contact"
      description="Numbers without a country code are read as Indian numbers."
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="primary" type="submit" form="create-contact" loading={create.isPending}>
            Add contact
          </Button>
        </>
      }
    >
      <form
        id="create-contact"
        noValidate
        className="grid gap-4"
        onSubmit={form.handleSubmit((v) => {
          setExistingId(null);
          create.mutate(v);
        })}
      >
        <Field
          label="Phone"
          error={errors.phone?.message}
          hint={existingId ? <Link className="text-spot underline" href={`/contacts/${existingId}`}>Open the existing contact</Link> : undefined}
        >
          <Input type="tel" autoComplete="off" inputMode="tel" placeholder="+91 98765 43210" {...form.register('phone')} />
        </Field>
        <Field label="Name" error={errors.fullName?.message}>
          <Input autoComplete="off" {...form.register('fullName')} />
        </Field>
        <Field label="Email" error={errors.email?.message}>
          <Input type="email" autoComplete="off" {...form.register('email')} />
        </Field>
        <Field label="Consent" hint="Opted out contacts never receive campaigns.">
          <Select {...form.register('optInStatus')}>
            {OPT_IN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {OPT_IN_LABELS[s]}
              </option>
            ))}
          </Select>
        </Field>
        {errors.root ? (
          <p role="alert" className="text-sm text-critical">
            {errors.root.message}
          </p>
        ) : null}
      </form>
    </Sheet>
  );
}
