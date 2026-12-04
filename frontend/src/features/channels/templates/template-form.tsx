'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { apiFetch } from '@/lib/api/client';
import { useChannels } from '../api';
import { FormError, Section } from '../shared';
import { ButtonsEditor } from './buttons-editor';
import { CarouselEditor, emptyCard } from './carousel-editor';
import { BUTTON_TYPES, CATEGORIES, defaultTemplate, HEADER_TYPES, LANGUAGES, LIMITS, templateSchema, toComponents, variablesIn, type TemplateValues } from './model';
import { TemplatePreview } from './template-preview';

interface CreatedTemplate {
  id: string;
  status: string;
}

export function TemplateForm() {
  const router = useRouter();
  const qc = useQueryClient();
  const channels = useChannels();
  const usable = (channels.data ?? []).filter((c) => c.capabilities.templateManagement !== false && c.status !== 'DISCONNECTED');
  const form = useForm<TemplateValues>({
    resolver: zodResolver(templateSchema),
    defaultValues: defaultTemplate,
  });
  const values = useWatch({ control: form.control }) as TemplateValues;
  const create = useMutation({
    mutationFn: (v: TemplateValues) =>
      apiFetch<CreatedTemplate>('/templates', {
        method: 'POST',
        json: { channelId: v.channelId, name: v.name, language: v.language, category: v.category, components: toComponents(v) },
      }),
    onSuccess: (t) => {
      void qc.invalidateQueries({ queryKey: ['templates'] });
      toast.success(t.status === 'APPROVED' ? 'Template approved' : 'Template submitted to Meta for review');
      router.push('/settings/templates');
    },
  });
  const { errors } = form.formState;
  const { register } = form;
  const vars = variablesIn(values.body ?? '');

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={form.handleSubmit((v) => create.mutate(v))} className="grid gap-8 px-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid min-w-0 content-start gap-8">
          <Section title="Basics">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="WhatsApp number" error={errors.channelId?.message} hint={channels.isSuccess && usable.length === 0 ? 'Connect a number that supports templates first.' : undefined}>
                <Select {...register('channelId')}>
                  <option value="">Choose a number</option>
                  {usable.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
              <Field label="Template name" hint="Lowercase letters, digits and underscores, such as order_shipped" error={errors.name?.message}>
                <Input {...register('name')} autoComplete="off" spellCheck={false} />
              </Field>
              <Field label="Language" error={errors.language?.message}>
                <Select {...register('language')}>
                  {LANGUAGES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </Select>
              </Field>
              <Field label="Category" hint="Marketing for offers, utility for order and account updates." error={errors.category?.message}>
                <Select {...register('category')}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c.charAt(0) + c.slice(1).toLowerCase()}</option>)}
                </Select>
              </Field>
            </div>
          </Section>

          {!values.carousel ? (
            <Section title="Header">
              <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
                <Field label="Header type">
                  <Select {...register('headerType')}>
                    {HEADER_TYPES.map((t) => <option key={t} value={t}>{t === 'NONE' ? 'None' : t.charAt(0) + t.slice(1).toLowerCase()}</option>)}
                  </Select>
                </Field>
                {values.headerType === 'TEXT' ? (
                  <Field label="Header text" hint={`${values.headerText?.length ?? 0} / ${LIMITS.headerText}. One variable {{1}} allowed.`} error={errors.headerText?.message}>
                    <Input {...register('headerText')} />
                  </Field>
                ) : values.headerType !== 'NONE' ? (
                  <Field label="Sample media URL" hint="Meta reviews this sample; each send attaches its own media." error={errors.headerMedia?.message}>
                    <Input type="url" {...register('headerMedia')} placeholder="https://cdn.example.com/banner.jpg" />
                  </Field>
                ) : null}
              </div>
              {values.headerType === 'TEXT' && variablesIn(values.headerText ?? '').length > 0 ? (
                <Field label="Example for header {{1}}" error={errors.headerSample?.message} className="max-w-sm">
                  <Input {...register('headerSample')} />
                </Field>
              ) : null}
            </Section>
          ) : null}

          <Section title="Body">
            <Field label="Message" hint={`${values.body?.length ?? 0} / ${LIMITS.body}. Use {{1}}, {{2}} for personal details and *bold*, _italic_.`} error={errors.body?.message}>
              <Textarea rows={6} {...register('body')} placeholder="Hi {{1}}, your order {{2}} has shipped." />
            </Field>
            {vars.length > 0 ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {vars.map((n) => (
                  <Field key={n} label={`Example for {{${n}}}`} error={errors.samples?.[n - 1]?.message}>
                    <Input {...register(`samples.${n - 1}`)} />
                  </Field>
                ))}
              </div>
            ) : null}
            {!values.carousel ? (
              <Field label="Footer (optional)" hint={`${values.footer?.length ?? 0} / ${LIMITS.footer}`} error={errors.footer?.message}>
                <Input {...register('footer')} placeholder="Reply STOP to opt out" />
              </Field>
            ) : null}
          </Section>

          <Section
            title={values.carousel ? 'Carousel cards' : 'Buttons'}
            actions={
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={values.carousel}
                  onCheckedChange={(on) => {
                    form.setValue('carousel', on);
                    if (on && form.getValues('cards').length === 0) form.setValue('cards', [emptyCard()]);
                  }}
                />
                Carousel
              </label>
            }
          >
            {values.carousel ? <CarouselEditor /> : <ButtonsEditor name="buttons" allowed={BUTTON_TYPES} max={LIMITS.buttons} />}
          </Section>

          <div className="grid gap-3">
            <FormError error={create.error} />
            <div className="flex gap-2">
              <Button type="submit" variant="primary" loading={create.isPending}>Submit for approval</Button>
              <Button onClick={() => router.push('/settings/templates')}>Cancel</Button>
            </div>
          </div>
        </div>
        <aside className="lg:sticky lg:top-4 lg:self-start">
          <TemplatePreview values={values} />
        </aside>
      </form>
    </FormProvider>
  );
}
