'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, GitMerge } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatDateTime, formatMoneyMinor, formatNumber } from '@/lib/utils';
import { contactKeys, useAttributeDefinitions } from '../api';
import { Forbidden, OptInBadge } from '../shared';
import { contactName, type ContactDetail } from '../types';
import { ConsentPanel } from './consent-panel';
import { MergeDialog } from './merge-dialog';
import { NotesPanel } from './notes-panel';
import { PrivacyActions } from './privacy-actions';
import { ProfileForm } from './profile-form';
import { TagsPanel } from './tags-panel';
import { Timeline } from './timeline';

export function ContactDetailPage({ id }: { id: string }) {
  const { can } = useAuth();
  const [merging, setMerging] = useState(false);
  const contact = useQuery({
    queryKey: contactKeys.detail(id),
    queryFn: () => apiFetch<ContactDetail>(`/contacts/${id}`),
    enabled: can('contacts:read'),
  });
  const definitions = useAttributeDefinitions();

  if (!can('contacts:read')) return <Forbidden what="contacts" />;
  if (contact.isPending) {
    return (
      <div className="grid gap-3 p-6">
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (contact.isError) return <ErrorState error={contact.error} onRetry={() => contact.refetch()} />;

  const c = contact.data;
  const canWrite = can('contacts:write') && !c.deletedAt && !c.erasedAt;
  const name = contactName(c);
  const ltv = Math.round(Number(c.lifetimeValue || 0) * 100);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)]">
      <header className="grid grid-cols-[minmax(0,1fr)] gap-2 border-b border-rule px-4 pb-4 pt-5 lg:px-6">
        <Link href="/contacts" className="inline-flex w-fit items-center gap-1 text-sm text-ink-soft hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden /> Contacts
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="grid min-w-0 gap-1">
            <h1 className="truncate text-2xl font-semibold tracking-tight" title={name}>
              {name}
            </h1>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-soft">
              <span className="tabular-nums">{c.phoneE164}</span>
              <OptInBadge status={c.optInStatus} />
              <span>Added {formatDateTime(c.createdAt)}</span>
              <span className="tabular-nums">
                {formatNumber(c.orderCount)} orders, {formatMoneyMinor(ltv)} lifetime
              </span>
            </p>
          </div>
          {can('contacts:write', 'contacts:delete') && !c.deletedAt ? (
            <Button onClick={() => setMerging(true)}>
              <GitMerge /> Merge into another
            </Button>
          ) : null}
        </div>
        {c.deletedAt ? <p className="text-sm font-medium text-critical">This contact was deleted on {formatDateTime(c.deletedAt)}.</p> : null}
      </header>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-8 px-4 py-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:px-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="grid content-start gap-8">
          {definitions.isPending ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <ProfileForm contact={c} definitions={definitions.data ?? []} canWrite={canWrite} />
          )}
          <TagsPanel contactId={c.id} tags={c.tags} canWrite={canWrite} />
          <ConsentPanel contactId={c.id} status={c.optInStatus} canWrite={canWrite} />
          <PrivacyActions contactId={c.id} erased={!!c.erasedAt} />
        </div>
        <div className="grid content-start gap-8">
          <NotesPanel contactId={c.id} canWrite={canWrite} />
          <Timeline contactId={c.id} />
        </div>
      </div>
      <MergeDialog contact={c} open={merging} onOpenChange={setMerging} />
    </div>
  );
}
