'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useDebounced } from '@/hooks/use-debounced';
import { apiFetch, describeError } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { contactKeys, useContacts } from '../api';
import { contactName, type Contact } from '../types';

// Merging keeps the chosen contact and folds this one into it, so the confirmation names both.
export function MergeDialog({ contact, open, onOpenChange }: { contact: Contact; open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState<Contact | null>(null);
  const term = useDebounced(search.trim(), 300);
  const results = useContacts({ search: term, pageSize: 8 }, open && term.length >= 2);
  const options = (results.data?.items ?? []).filter((c) => c.id !== contact.id);

  const merge = useMutation({
    mutationFn: (primary: Contact) => apiFetch('/contacts/merge', { method: 'POST', json: { primaryId: primary.id, secondaryId: contact.id } }),
    onSuccess: (_, primary) => {
      toast.success(`Merged into ${contactName(primary)}`);
      void queryClient.invalidateQueries({ queryKey: contactKeys.all });
      onOpenChange(false);
      router.push(`/contacts/${primary.id}`);
    },
    onError: (e) => toast.error(describeError(e)),
  });

  const close = (next: boolean) => {
    if (!next) {
      setSearch('');
      setTarget(null);
    }
    onOpenChange(next);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title="Merge into another contact"
      description={
        target
          ? `${contactName(contact)} will be folded into ${contactName(target)}: conversations, notes, tags and campaign history move over and this record is deleted. This cannot be undone.`
          : 'Find the contact to keep. This one is merged into it.'
      }
      footer={
        target ? (
          <>
            <Button onClick={() => setTarget(null)} disabled={merge.isPending}>
              Back
            </Button>
            <Button variant="danger" loading={merge.isPending} onClick={() => merge.mutate(target)}>
              Merge into {contactName(target)}
            </Button>
          </>
        ) : undefined
      }
    >
      {target ? null : (
        <div className="grid gap-2">
          <Input autoFocus type="search" aria-label="Find contact" placeholder="Name, phone or email" value={search} onChange={(e) => setSearch(e.target.value)} />
          <ul className="max-h-64 divide-y divide-rule overflow-y-auto" aria-label="Matching contacts">
            {term.length < 2 ? <li className="py-2 text-sm text-ink-muted">Type at least two characters.</li> : null}
            {term.length >= 2 && results.isFetching && options.length === 0 ? <li className="py-2 text-sm text-ink-muted">Searching</li> : null}
            {term.length >= 2 && !results.isFetching && options.length === 0 ? <li className="py-2 text-sm text-ink-muted">No other contact matches.</li> : null}
            {options.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setTarget(c)}
                  className={cn('flex w-full items-baseline justify-between gap-3 px-1 py-2 text-left hover:bg-paper-sunk')}
                >
                  <span className="run-in truncate">{contactName(c)}</span>
                  <span className="shrink-0 text-2xs tabular-nums text-ink-muted">{c.phoneE164}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
