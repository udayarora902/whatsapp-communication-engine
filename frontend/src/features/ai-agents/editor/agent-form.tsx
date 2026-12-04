'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useEffect } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { useChannels } from '@/features/automations/api';
import { useKnowledgeSources, useSaveAgent } from '../api';
import { PROVIDERS, type Agent } from '../types';
import { agentSchema, toPayload, toValues, type AgentValues } from './agent-schema';
import { MultiCheck, Section, SwitchField } from './form-parts';

const MODEL_HINTS: Record<string, string> = {
  anthropic: 'For example claude-sonnet-5-5. Leave empty for the default.',
  openai: 'Leave empty for the default OpenAI model.',
  gemini: 'Leave empty for the default Gemini model.',
  mock: 'Deterministic test model for staging; it never calls a real provider.',
};

export function AgentForm({ agent, onSaved }: { agent?: Agent; onSaved: (agent: Agent) => void }) {
  const { can } = useAuth();
  const canWrite = can('ai_agents:write');
  const save = useSaveAgent(agent?.id);
  const sources = useKnowledgeSources({ page: 1, pageSize: 200 });
  const channels = useChannels(can('channels:read'));
  const form = useForm<AgentValues>({ resolver: zodResolver(agentSchema), defaultValues: toValues(agent) });
  const { register, control, formState } = form;
  const e = formState.errors;
  const provider = useWatch({ control, name: 'provider' });

  // Unsaved edits are easy to lose on a long form; the browser asks before leaving.
  useEffect(() => {
    if (!formState.isDirty) return;
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [formState.isDirty]);

  const submit = form.handleSubmit(async (values) => {
    try {
      const saved = await save.mutateAsync(toPayload(values));
      form.reset(toValues(saved));
      toast.success(agent ? 'Agent saved' : 'Agent created as a draft');
      onSaved(saved);
    } catch (error) {
      form.setError('root', { message: describeError(error) });
    }
  });

  return (
    <form onSubmit={submit} noValidate className="grid gap-6">
      <fieldset disabled={!canWrite} className="grid gap-6">
        <Section id="basics" title="Agent" description="What customers and your team see.">
          <Field label="Name" error={e.name?.message}>
            <Input {...register('name')} placeholder="Order help" />
          </Field>
          <Field label="Description" error={e.description?.message}>
            <Input {...register('description')} placeholder="Answers order and delivery questions" />
          </Field>
          <Field label="Greeting" error={e.greeting?.message} hint="Optional first message when it picks up a new conversation.">
            <Textarea {...register('greeting')} className="min-h-14" />
          </Field>
        </Section>

        <Section id="instructions" title="Instructions" description="How it should behave. Be specific about what it may promise.">
          <Field label="Instructions" error={e.instructions?.message}>
            <Textarea {...register('instructions')} className="min-h-40" placeholder="You help customers of Kesar Naturals with orders, delivery and returns. Answer from the knowledge base..." />
          </Field>
          <Field label="Personality" error={e.personality?.message}>
            <Input {...register('personality')} placeholder="Warm, brief, Indian English" />
          </Field>
        </Section>

        <Section id="model" title="Model" description="Provider, model and limits per reply and conversation.">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Provider" error={e.provider?.message}>
              <Select {...register('provider')}>
                {PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Model" error={e.model?.message} hint={MODEL_HINTS[provider]}>
              <Input {...register('model')} />
            </Field>
            <Field label="Temperature" error={e.temperature?.message} hint="0 is consistent, 1 is varied.">
              <Input {...register('temperature')} inputMode="decimal" />
            </Field>
            <Field label="Language" error={e.language?.message}>
              <Input {...register('language')} />
            </Field>
            <Field label="Max tokens per reply" error={e.maxOutputTokens?.message}>
              <Input {...register('maxOutputTokens')} inputMode="numeric" />
            </Field>
            <Field label="Max turns per conversation" error={e.maxTurnsPerConversation?.message}>
              <Input {...register('maxTurnsPerConversation')} inputMode="numeric" />
            </Field>
          </div>
        </Section>

        <Section id="knowledge" title="Knowledge" description="Sources it answers from. Only ready sources are searched.">
          <MultiCheck
            control={control}
            name="knowledgeSourceIds"
            label="Knowledge sources"
            error={e.knowledgeSourceIds?.message}
            options={(sources.data?.items ?? []).map((s) => ({ value: s.id, label: s.name, meta: <StatusBadge status={s.status} /> }))}
            empty={
              sources.isPending ? 'Loading sources' : <>No sources yet. <Link className="underline" href="/ai-agents/knowledge">Add one</Link> first.</>
            }
          />
        </Section>

        <Section id="rules" title="Response rules" description="Guard rails applied to every reply.">
          <Field label="Allowed topics" hint="One per line. Empty allows any topic." error={e.allowedTopics?.message}>
            <Textarea {...register('allowedTopics')} className="min-h-16" />
          </Field>
          <Field label="Forbidden topics" hint="One per line." error={e.forbiddenTopics?.message}>
            <Textarea {...register('forbiddenTopics')} className="min-h-16" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Max reply length (characters)" error={e.maxMessageLength?.message}>
              <Input {...register('maxMessageLength')} inputMode="numeric" placeholder="1000" />
            </Field>
            <Field label="Disclaimer to include" error={e.mustIncludeDisclaimer?.message}>
              <Input {...register('mustIncludeDisclaimer')} />
            </Field>
          </div>
          <Field label="Fallback message" error={e.fallbackMessage?.message} hint="Sent when it cannot answer safely.">
            <Input {...register('fallbackMessage')} />
          </Field>
        </Section>

        <Section id="escalation" title="Hand over to a person" description="When the agent stops and the conversation goes to your team.">
          <Field label="Keywords" hint="One per line, such as refund or complaint." error={e.keywords?.message}>
            <Textarea {...register('keywords')} className="min-h-16" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="After this many turns" error={e.afterTurns?.message}>
              <Input {...register('afterTurns')} inputMode="numeric" />
            </Field>
            <Field label="Team id" error={e.teamId?.message} hint="Optional. Team that receives handovers.">
              <Input {...register('teamId')} />
            </Field>
          </div>
          <SwitchField control={control} name="onToolFailure" label="When a tool fails" />
          <SwitchField control={control} name="onLowConfidence" label="When it is unsure" />
        </Section>

        <Section id="operate" title="Where it works" description="Channels, automatic pickup, spend and privacy.">
          <SwitchField control={control} name="autoHandleNewConversations" label="Answer new conversations automatically" hint="Only while the agent is active." />
          <MultiCheck
            control={control}
            name="channelIds"
            label="WhatsApp numbers"
            options={(channels.data ?? []).map((c) => ({ value: c.id, label: c.name }))}
            empty={channels.isPending && can('channels:read') ? 'Loading numbers' : 'No numbers to choose from. Without any, it works on all numbers.'}
          />
          <Field label="Monthly budget (USD)" error={e.monthlyBudgetUsd?.message} hint="Replies stop for the month once spent. Empty means no cap.">
            <Input {...register('monthlyBudgetUsd')} inputMode="decimal" />
          </Field>
          <SwitchField control={control} name="redactPii" label="Hide personal data from the model" hint="Masks emails, phone and card numbers before text is sent." />
        </Section>
      </fieldset>

      {e.root ? (
        <p role="alert" className="text-sm font-medium text-critical">
          {e.root.message}
        </p>
      ) : null}
      {canWrite ? (
        <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t border-rule bg-paper py-3">
          {formState.isDirty ? <span className="text-sm text-ink-soft">Unsaved changes</span> : null}
          <Button type="submit" variant="primary" loading={formState.isSubmitting} disabled={!!agent && !formState.isDirty}>
            {agent ? 'Save changes' : 'Create agent'}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
