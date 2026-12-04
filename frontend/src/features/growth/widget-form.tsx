'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Sheet } from '@/components/ui/sheet';
import { useChannels } from '@/features/channels/api';
import { FormError } from '@/features/channels/shared';
import { useGrowthMutation, type Widget, type WidgetSettings } from './api';
import { WidgetPreview } from './widget-preview';

const ORIGIN = /^https:\/\/(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(:\d{1,5})?$/;
const origins = (text: string) => text.split(/[\s,]+/).map((o) => o.trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean);

const schema = z.object({
  name: z.string().trim().min(1, 'Name the widget').max(120),
  channelId: z.string().min(1, 'Choose the number customers will message'),
  origins: z.string().superRefine((text, ctx) => {
    const list = origins(text);
    if (list.length === 0) ctx.addIssue({ code: 'custom', message: 'Add at least one site, such as https://shop.example.com' });
    if (list.length > 20) ctx.addIssue({ code: 'custom', message: 'At most 20 sites' });
    const bad = list.find((o) => !ORIGIN.test(o));
    if (bad) ctx.addIssue({ code: 'custom', message: `${bad} is not an https origin. Use https://domain or https://*.domain` });
  }),
  position: z.enum(['left', 'right']),
  brandColor: z.string().regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Use a hex colour such as #25D366'),
  ctaLabel: z.string().trim().min(1, 'Enter the button label').max(40, 'At most 40 characters'),
  greetingText: z.string().max(500),
  prefilledText: z.string().max(500),
  delaySeconds: z.coerce.number<number>().int().min(0, 'At least 0').max(120, 'At most 120 seconds'),
  showOnMobile: z.boolean(),
  showOnDesktop: z.boolean(),
  optIn: z.boolean(),
  isActive: z.boolean(),
});
type Values = z.infer<typeof schema>;

const DEFAULTS: WidgetSettings = {
  position: 'right', brandColor: '#25D366', greetingText: 'Hi there! How can we help you?', prefilledText: '', ctaLabel: 'Chat on WhatsApp',
  showOnMobile: true, showOnDesktop: true, delaySeconds: 0, optInForm: { enabled: false, fields: [], consentText: 'I agree to receive messages from this business on WhatsApp.' }, tagNames: [],
};

function toBody(v: Values, current: WidgetSettings) {
  return {
    name: v.name,
    channelId: v.channelId,
    allowedOrigins: origins(v.origins),
    isActive: v.isActive,
    settings: {
      position: v.position, brandColor: v.brandColor, ctaLabel: v.ctaLabel, greetingText: v.greetingText, prefilledText: v.prefilledText,
      delaySeconds: v.delaySeconds, showOnMobile: v.showOnMobile, showOnDesktop: v.showOnDesktop,
      optInForm: { ...current.optInForm, enabled: v.optIn },
    },
  };
}

export function WidgetSheet({ widget, onClose, onSaved }: { widget: Widget | null; onClose: () => void; onSaved: (w: Widget) => void }) {
  const channels = useChannels();
  const s = widget?.settings ?? DEFAULTS;
  const save = useGrowthMutation<ReturnType<typeof toBody>, Widget>('widgets', widget ? 'PATCH' : 'POST', widget?.id);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: widget?.name ?? '', channelId: widget?.channelId ?? '', origins: widget?.allowedOrigins.join('\n') ?? '',
      position: s.position, brandColor: s.brandColor, ctaLabel: s.ctaLabel, greetingText: s.greetingText, prefilledText: s.prefilledText,
      delaySeconds: s.delaySeconds, showOnMobile: s.showOnMobile, showOnDesktop: s.showOnDesktop, optIn: s.optInForm.enabled, isActive: widget?.isActive ?? true,
    },
  });
  const live = useWatch({ control: form.control });
  const { errors } = form.formState;
  const { register } = form;
  const previewSettings: WidgetSettings = { ...s, position: live.position ?? s.position, brandColor: /^#[0-9a-fA-F]{3,6}$/.test(live.brandColor ?? '') ? (live.brandColor as string) : s.brandColor, ctaLabel: live.ctaLabel || s.ctaLabel, greetingText: live.greetingText ?? '' };

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={widget ? `Edit ${widget.name}` : 'New chat widget'} description="A WhatsApp button for your website. Visitors tap it to start a chat with your number." className="w-[min(40rem,100vw)]">
      <form
        noValidate
        className="grid gap-3"
        onSubmit={form.handleSubmit((v) => save.mutate(toBody(v, s), { onSuccess: (w) => { toast.success(widget ? 'Widget saved' : 'Widget created'); onSaved(w); } }))}
      >
        <Field label="Name" error={errors.name?.message}><Input {...register('name')} placeholder="Store website" /></Field>
        <Field label="WhatsApp number" error={errors.channelId?.message}>
          <Select {...register('channelId')}>
            <option value="">Choose a number</option>
            {(channels.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Allowed sites" hint="One https origin per line. The widget refuses to run elsewhere." error={errors.origins?.message}>
          <Textarea rows={2} {...register('origins')} placeholder="https://kesarnaturals.in" spellCheck={false} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Button label" error={errors.ctaLabel?.message}><Input {...register('ctaLabel')} /></Field>
          <Field label="Colour" error={errors.brandColor?.message}><Input {...register('brandColor')} /></Field>
          <Field label="Position">
            <Select {...register('position')}><option value="right">Bottom right</option><option value="left">Bottom left</option></Select>
          </Field>
        </div>
        <Field label="Greeting" error={errors.greetingText?.message}><Input {...register('greetingText')} /></Field>
        <Field label="Message typed for the visitor" error={errors.prefilledText?.message}><Input {...register('prefilledText')} /></Field>
        <div className="grid gap-3 sm:grid-cols-[8rem_1fr] sm:items-end">
          <Field label="Delay (seconds)" error={errors.delaySeconds?.message}><Input type="number" min={0} max={120} {...register('delaySeconds')} /></Field>
          <div className="flex flex-wrap gap-4 pb-1.5 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[var(--color-spot)]" {...register('showOnDesktop')} />Desktop</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[var(--color-spot)]" {...register('showOnMobile')} />Mobile</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[var(--color-spot)]" {...register('optIn')} />Ask for opt in first</label>
            {widget ? <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-[var(--color-spot)]" {...register('isActive')} />Active</label> : null}
          </div>
        </div>
        <WidgetPreview scriptUrl={widget?.scriptUrl ?? null} settings={previewSettings} />
        <FormError error={save.error} />
        <div><Button type="submit" variant="primary" loading={save.isPending}>{widget ? 'Save widget' : 'Create widget'}</Button></div>
      </form>
    </Sheet>
  );
}
