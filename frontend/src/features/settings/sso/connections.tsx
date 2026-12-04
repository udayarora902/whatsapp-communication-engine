'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { apiFetch } from '@/lib/api/client';
import { Section } from '../shared/section';
import { ConnectionEntry } from './connection-entry';
import { SsoCreateSheet } from './sso-create-sheet';
import { SSO_KEY, type SsoConnection } from './types';

export function SsoConnections() {
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const list = useQuery({ queryKey: SSO_KEY, queryFn: () => apiFetch<SsoConnection[]>('/sso/connections') });
  const add = <Button variant="primary" onClick={() => setCreating(true)}><Plus /> New connection</Button>;
  return (
    <Section id="sso" title="Connections" description="Sign in through Okta, Azure AD, Google Workspace or any SAML 2.0 or OpenID Connect provider." actions={list.data?.length ? add : null}>
      {list.isPending ? (
        <SkeletonRows rows={3} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.length === 0 ? (
        <EmptyState title="No single sign on yet" body="Connect your identity provider so your team signs in with their company account and leavers lose access when IT removes them." action={add} />
      ) : (
        <div className="grid gap-6">
          {list.data.map((c) => (
            <ConnectionEntry key={c.id} connection={c} />
          ))}
        </div>
      )}
      <SsoCreateSheet
        open={creating}
        onOpenChange={setCreating}
        onCreated={(c) => {
          toast.success(`${c.name} created. Verify its domains next.`);
          void queryClient.invalidateQueries({ queryKey: SSO_KEY });
        }}
      />
    </Section>
  );
}
