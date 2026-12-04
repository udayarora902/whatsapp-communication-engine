'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { useChannels } from '@/features/channels/api';
import { FormError } from '@/features/channels/shared';
import { useGrowthMutation, type EntryLink } from './api';

const utmField = z.string().trim().max(100, 'At most 100 characters');
const schema = z.object({
  name: z.string().trim().min(1, 'Name the link').max(120),
  channelId: z.string().min(1, 'Choose the number customers will message'),
  prefilledText: z.string().max(500, 'At most 500 characters'),
  tags: z.string().refine((v) => v.split(',').every((t) => t.trim().length <= 60), 'Each tag is at most 60 characters'),
  source: utmField,
  medium: utmField,
  campaign: utmField,
  isActive: z.boolean(),
});
type Values = z.infer<typeof schema>;

function toBody(v: Values) {
  const utm = Object.fromEntries(Object.entries({ source: v.source, medium: v.medium, campaign: v.campaign }).filter(([, x]) => x));
  return {
    name: v.name,
    channelId: v.channelId,
    prefilledText: v.prefilledText.trim() || undefined,
    tagNames: Array.from(new Set(v.tags.split(',').map((t) => t.trim()).filter(Boolean))).slice(0, 20),
    utm,
    isActive: v.isActive,
  };
}

export function EntryLinkSheet({ link, open, onOpenChange, onSaved }: { link: EntryLink | null; open: boolean; onOpenChange: (o: boolean) => void; onSaved: (l: EntryLink) => void }) {
  const channels = useChannels();
  const save = useGrowthMutation<ReturnType<typeof toBody>, EntryLink>('links', link ? 'PATCH' : 'POST', link?.id);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: link?.name ?? '',
      channelId: link?.channelId ?? '',
      prefilledText: link?.prefilledText ?? '',
      tags: link?.tagNames.join(', ') ?? '',
      source: link?.utm.source ?? '',
      medium: link?.utm.medium ?? '',
      campaign: link?.utm.campaign ?? '',
      isActive: link?.isActive ?? true,
    },
  });
  const { errors } = form.formState;
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={link ? `Edit ${link.name}` : 'New entry link'}
      description="A short link and QR code that opens WhatsApp with your message typed in. Tags and source are applied to everyone who starts a chat."
    >
      <form
        noValidate
        className="grid gap-3"
        onSubmit={form.handleSubmit((v) =>
          save.mutate(toBody(v), {
            onSuccess: (saved) => {
              toast.success(link ? 'Link saved' : 'Link created');
              onSaved(saved);
            },
          }),
        )}
      >
        <Field label="Name" error={errors.name?.message}><Input {...form.register('name')} placeholder="Instagram bio" /></Field>
        <Field label="WhatsApp number" error={errors.channelId?.message}>
          <Select {...form.register('channelId')}>
            <option value="">Choose a number</option>
            {(channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Message typed for the customer" hint="They can edit it before sending." error={errors.prefilledText?.message}>
          <Textarea rows={3} {...form.register('prefilledText')} placeholder="Hi, I want to know about the Diwali offer" />
        </Field>
        <Field label="Tags" hint="Comma separated" error={errors.tags?.message}><Input {...form.register('tags')} placeholder="instagram, diwali" /></Field>
        <fieldset className="grid gap-2 sm:grid-cols-3">
          <legend className="label-caps mb-1">Source tracking</legend>
          <Field label="Source" error={errors.source?.message}><Input {...form.register('source')} placeholder="instagram" /></Field>
          <Field label="Medium" error={errors.medium?.message}><Input {...form.register('medium')} placeholder="bio" /></Field>
          <Field label="Campaign" error={errors.campaign?.message}><Input {...form.register('campaign')} placeholder="diwali" /></Field>
        </fieldset>
        {link ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--color-spot)]" {...form.register('isActive')} />
            Active. Inactive links stop redirecting.
          </label>
        ) : null}
        <FormError error={save.error} />
        <div><Button type="submit" variant="primary" loading={save.isPending}>{link ? 'Save link' : 'Create link'}</Button></div>
      </form>
    </Sheet>
  );
}
