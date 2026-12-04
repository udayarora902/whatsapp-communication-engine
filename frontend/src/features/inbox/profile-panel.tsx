'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { useAuth } from '@/lib/auth/auth-context';
import { formatDateTime } from '@/lib/utils';
import { fetchTimeline, inboxKeys } from './api';
import { contactName } from './format';
import type { ConversationDetail } from './types';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-2 py-1.5 text-sm">
      <dt className="label-caps pt-0.5">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-rule px-4 py-3">
      <h3 className="run-in mb-1.5 text-sm uppercase tracking-wide text-ink-soft">{title}</h3>
      {children}
    </section>
  );
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function RecentCampaigns({ contactId }: { contactId: string }) {
  const timeline = useQuery({ queryKey: inboxKeys.timeline(contactId), queryFn: () => fetchTimeline(contactId), staleTime: 60_000 });
  if (timeline.isPending) return <Skeleton className="h-10 w-full" />;
  if (timeline.isError) return <p className="text-sm text-ink-muted">Campaign history did not load.</p>;
  const campaigns = timeline.data.items.filter((i) => i.type === 'campaign_recipient').slice(0, 5);
  if (campaigns.length === 0) return <p className="text-sm text-ink-muted">Not part of any campaign yet.</p>;
  return (
    <ul className="grid gap-1.5">
      {campaigns.map((c) => (
        <li key={c.id} className="flex items-baseline justify-between gap-2 text-sm">
          <Link href={`/campaigns/${String(c.data.campaignId)}`} className="min-w-0 truncate text-ink hover:underline">
            {text(c.data.campaignName) ?? 'Campaign'}
          </Link>
          <StatusBadge status={text(c.data.status)} />
        </li>
      ))}
    </ul>
  );
}

export function ProfilePanel({ conversation, loading, error, onRetry, backHref }: {
  conversation: ConversationDetail | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  backHref: string;
}) {
  const { can } = useAuth();
  const back = (
    <Link href={backHref} scroll={false} className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'xl:hidden' })}>
      <ArrowLeft /> Back to conversation
    </Link>
  );
  if (loading) {
    return (
      <div className="grid gap-3 p-4" role="status" aria-label="Loading profile">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (error || !conversation) return <div>{back}<ErrorState error={error} onRetry={onRetry} /></div>;
  const contact = conversation.contact;
  const referral = conversation.referral;
  const consent = contact.consent;
  return (
    <div className="pb-6">
      <div className="px-2 pt-2">{back}</div>
      <header className="grid gap-0.5 px-4 pb-3 pt-2">
        <h2 className="run-in text-xl [overflow-wrap:anywhere]">{contactName(contact)}</h2>
        <p className="text-sm tabular-nums text-ink-soft">{contact.phoneE164}</p>
        {can('contacts:read') ? (
          <Link href={`/contacts/${contact.id}`} className="mt-1 text-sm font-medium text-spot underline">
            Open contact
          </Link>
        ) : null}
      </header>
      <Section title="Details">
        <dl>
          <Row label="Email">{contact.email ?? <span className="text-ink-muted">Not given</span>}</Row>
          {contact.locale ? <Row label="Language">{contact.locale}</Row> : null}
          <Row label="Conversations">{contact.conversationsCount}</Row>
          <Row label="Team">{conversation.team?.name ?? <span className="text-ink-muted">None</span>}</Row>
        </dl>
      </Section>
      <Section title="Consent">
        <dl>
          <Row label="Marketing">
            <StatusBadge status={consent.status} />
          </Row>
          {consent.optedInAt ? <Row label="Opted in">{formatDateTime(consent.optedInAt)}</Row> : null}
          {consent.optedOutAt ? <Row label="Opted out">{formatDateTime(consent.optedOutAt)}</Row> : null}
        </dl>
        {consent.status === 'OPTED_OUT' ? <p className="mt-1 text-sm text-critical">Do not send marketing templates to this customer.</p> : null}
      </Section>
      <Section title="Tags">
        {contact.tags.length === 0 ? (
          <p className="text-sm text-ink-muted">No tags.</p>
        ) : (
          <ul className="flex flex-wrap gap-1">
            {contact.tags.map((t) => (
              <li key={t.id}><Badge>{t.name}</Badge></li>
            ))}
          </ul>
        )}
        {conversation.labels.length > 0 ? (
          <>
            <h4 className="label-caps mb-1 mt-3">Conversation labels</h4>
            <ul className="flex flex-wrap gap-1">
              {conversation.labels.map((l) => (
                <li key={l.id}><Badge tone="spot">{l.name}</Badge></li>
              ))}
            </ul>
          </>
        ) : null}
      </Section>
      {referral ? (
        <Section title="Came from an ad">
          <dl>
            {text(referral.headline) ? <Row label="Ad">{text(referral.headline)}</Row> : null}
            {text(referral.sourceType) ? <Row label="Source">{text(referral.sourceType)?.toLowerCase()}</Row> : null}
            {text(referral.sourceId) ? <Row label="Ad id">{text(referral.sourceId)}</Row> : null}
            {text(referral.receivedAt) ? <Row label="Clicked">{formatDateTime(text(referral.receivedAt))}</Row> : null}
            {text(referral.sourceUrl)?.startsWith('https://') ? (
              <Row label="Link">
                <a href={text(referral.sourceUrl) ?? undefined} target="_blank" rel="noreferrer noopener" className="text-spot underline">View ad</a>
              </Row>
            ) : null}
          </dl>
        </Section>
      ) : null}
      {can('contacts:read') ? (
        <Section title="Recent campaigns">
          <RecentCampaigns contactId={contact.id} />
        </Section>
      ) : null}
    </div>
  );
}
