'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { useAuth } from '@/lib/auth/auth-context';
import { useApprovedTemplates, useChannels } from '../api';
import type { Campaign } from '../types';
import { AbSection } from './ab-section';
import { AudienceSection } from './audience-section';
import { DeliverySection } from './delivery-section';
import { emptyValues, fromCampaign, schema, type Values } from './form-model';
import { MediaSection } from './media-section';
import { PreviewPanel } from './preview-panel';
import { Step } from './step';
import { TemplateSection } from './template-section';
import { disabledReasons, useCampaignActions, type ActionKind } from './use-campaign-actions';

const ACTIONS: Array<[ActionKind, string]> = [
  ['draft', 'Save draft'],
  ['submit', 'Submit for approval'],
  ['schedule', 'Schedule'],
  ['start', 'Start now'],
];

export function CampaignForm({ campaign }: { campaign?: Campaign }) {
  const { can } = useAuth();
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: campaign ? fromCampaign(campaign) : emptyValues() });
  const { saved, busy, version, run, ensureSaved } = useCampaignActions(form, campaign);
  const channels = useChannels();
  const values = useWatch({ control: form.control }) as Values;
  const templates = useApprovedTemplates(values.channelId || undefined);
  const templateList = templates.data?.items ?? [];
  const template = templateList.find((t) => t.id === values.templateId);
  const channel = channels.data?.find((c) => c.id === values.channelId);
  const reasons = disabledReasons(values, { can, saved, channel });
  const { errors, isDirty } = form.formState;
  const shown = ACTIONS.filter(([kind]) => kind !== 'submit' || values.requiresApproval);

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={(e) => e.preventDefault()} className="flex min-h-full flex-col">
        <header className="grid gap-2 border-b border-rule px-4 pb-4 pt-5 lg:px-6">
          <Link href={saved ? `/campaigns/${saved.id}` : '/campaigns'} className="inline-flex w-fit items-center gap-1 text-sm text-ink-soft hover:text-ink">
            <ArrowLeft className="size-4" aria-hidden /> {saved ? 'Campaign' : 'Campaigns'}
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="min-w-0 truncate text-2xl font-semibold tracking-tight">{saved ? `Edit ${saved.name}` : 'New campaign'}</h1>
            {saved ? <StatusBadge status={saved.status} /> : null}
            {isDirty ? <span className="text-2xs text-ink-muted">Unsaved changes</span> : null}
          </div>
        </header>
        <div className="grid flex-1 gap-8 px-4 py-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:px-6">
          <div className="grid content-start gap-8">
            <Step n={1} title="Name and number">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Campaign name" error={errors.name?.message} hint="Only your team sees this.">
                  <Input maxLength={120} {...form.register('name')} />
                </Field>
                <Field
                  label="Send from"
                  error={errors.channelId?.message}
                  hint={!can('channels:read') ? 'You need channel access to pick a number.' : channels.data?.length === 0 ? 'Connect a WhatsApp number in settings first.' : undefined}
                >
                  <Select
                    {...form.register('channelId', {
                      onChange: () => form.setValue('templateId', '', { shouldDirty: true }),
                    })}
                  >
                    <option value="">Choose a number</option>
                    {channels.data?.map((c) => (
                      <option key={c.id} value={c.id} disabled={c.status !== 'CONNECTED'}>
                        {c.name}
                        {c.status !== 'CONNECTED' ? ` (${c.status.toLowerCase()})` : ''}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            </Step>
            <AudienceSection />
            <TemplateSection templates={templateList} loading={templates.isLoading} />
            <MediaSection template={template} />
            <AbSection templates={templateList} />
            <DeliverySection />
          </div>
          <aside className="lg:sticky lg:top-4 lg:self-start">
            <PreviewPanel campaignId={saved?.id} version={version} dirty={isDirty} template={template} mapping={values.mapping} ensureSaved={ensureSaved} />
          </aside>
        </div>
        <div className="sticky bottom-0 z-10 grid gap-2 border-t border-rule-strong bg-sheet px-4 py-3 lg:px-6">
          {errors.root ? (
            <p role="alert" className="text-sm font-medium text-critical">
              {errors.root.message}
            </p>
          ) : null}
          <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
            {shown.map(([kind, label]) => {
              const reason = reasons[kind];
              const reasonId = `reason-${kind}`;
              return (
                <div key={kind} className="grid max-w-56 gap-0.5">
                  <Button
                    variant={kind === 'start' ? 'primary' : 'secondary'}
                    disabled={!!reason || (busy !== null && busy !== kind)}
                    loading={busy === kind}
                    aria-describedby={reason ? reasonId : undefined}
                    onClick={() => void run(kind)}
                  >
                    {label}
                  </Button>
                  {reason && kind !== 'draft' ? (
                    <span id={reasonId} className="text-2xs leading-tight text-ink-muted">
                      {reason}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </form>
    </FormProvider>
  );
}
