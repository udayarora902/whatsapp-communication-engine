'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { ApiError, apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { contactKeys } from '../api';
import { Forbidden } from '../shared';
import { RuleGroupEditor } from './rule-group';
import { EMPTY_RULES, type RuleGroup } from './rule-model';
import { PreviewCount, useRuleOptions } from './segment-preview';
import type { Segment } from './segments-page';

export function SegmentEditor({ id }: { id?: string }) {
  const { can } = useAuth();
  const segment = useQuery({
    queryKey: [...contactKeys.segments, id],
    queryFn: () => apiFetch<Segment>(`/segments/${id}`),
    enabled: !!id && can('contacts:read'),
  });
  if (!can('contacts:read')) return <Forbidden what="segments" />;
  if (id && segment.isPending) return <Skeleton className="m-6 h-64" />;
  if (id && segment.isError) return <ErrorState error={segment.error} onRetry={() => segment.refetch()} />;
  return <SegmentForm key={segment.data?.updatedAt ?? 'new'} initial={segment.data} />;
}

function SegmentForm({ initial }: { initial?: Segment }) {
  const { can } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const options = useRuleOptions();
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [rules, setRules] = useState<RuleGroup>(initial?.rules ?? EMPTY_RULES);
  const [nameError, setNameError] = useState<string>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canManage = can('segments:manage');

  const save = useMutation({
    mutationFn: () =>
      apiFetch<Segment>(initial ? `/segments/${initial.id}` : '/segments', {
        method: initial ? 'PATCH' : 'POST',
        json: { name: name.trim(), description: description.trim() || undefined, rules },
      }),
    onSuccess: (saved) => {
      toast.success(`Saved ${saved.name}`);
      void queryClient.invalidateQueries({ queryKey: contactKeys.segments });
      router.push('/contacts/segments');
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409) setNameError(e.message);
    },
  });
  const remove = useMutation({
    mutationFn: () => apiFetch(`/segments/${initial?.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: contactKeys.segments });
      router.push('/contacts/segments');
    },
    onError: (e) => toast.error(describeError(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setNameError('Name the segment so campaigns can find it');
    setNameError(undefined);
    if (!save.isPending) save.mutate();
  };
  const ruleErrors = save.error instanceof ApiError ? ((save.error.details as { rules?: string[] })?.rules ?? []) : [];

  return (
    <form noValidate onSubmit={submit} className="mx-auto grid max-w-5xl gap-6 px-4 py-5 lg:px-6">
      <header className="grid gap-2">
        <Link href="/contacts/segments" className="inline-flex w-fit items-center gap-1 text-sm text-ink-soft hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden /> Segments
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">{initial ? 'Edit segment' : 'New segment'}</h1>
      </header>
      <fieldset disabled={!canManage} className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" error={nameError}>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Bought twice, not in 60 days" />
        </Field>
        <Field label="Description">
          <Input value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </fieldset>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <section aria-label="Rules" className="border-y border-rule-strong py-3">
          <fieldset disabled={!canManage}>
            <RuleGroupEditor group={rules} options={options} onChange={setRules} />
          </fieldset>
        </section>
        <aside className="lg:sticky lg:top-4 lg:self-start">
          <PreviewCount rules={rules} />
        </aside>
      </div>
      {ruleErrors.length > 0 || (save.isError && ruleErrors.length === 0 && !nameError) ? (
        <ul role="alert" className="grid gap-1 text-sm text-critical">
          {ruleErrors.length > 0 ? ruleErrors.map((r) => <li key={r}>{r}</li>) : <li>{describeError(save.error)}</li>}
        </ul>
      ) : null}
      {canManage ? (
        <div className="flex flex-wrap gap-2 border-t border-rule pt-4">
          <Button type="submit" variant="primary" loading={save.isPending}>
            Save segment
          </Button>
          <Link href="/contacts/segments" className="inline-flex h-8 items-center px-3 text-sm text-ink-soft hover:text-ink">
            Cancel
          </Link>
          {initial ? (
            <Button variant="danger" className="ml-auto" onClick={() => setConfirmDelete(true)}>
              Delete segment
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-ink-soft">You can view this segment. Editing needs the segments permission.</p>
      )}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${initial?.name ?? 'segment'}?`}
        body="This removes the saved rules. The contacts themselves are not changed."
        confirmLabel="Delete segment"
        onConfirm={() => remove.mutate()}
        pending={remove.isPending}
      />
    </form>
  );
}
