'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/states';
import { ApiError, apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { FormError, Section } from '../shared/section';
import { readRequireMfa, useOrganization } from '../shared/use-organization';
import { MFA_KEY, type MfaStatus } from './mfa-panel';

// Workspace wide requirement. The API refuses to turn it on for someone without MFA themselves
// (MFA_SETUP_REQUIRED), so an owner can never lock the whole team out including themselves.
export function RequireMfaToggle() {
  const { can, organization } = useAuth();
  const queryClient = useQueryClient();
  const org = useOrganization();
  const mine = useQuery({ queryKey: MFA_KEY, queryFn: () => apiFetch<MfaStatus>('/auth/mfa') });
  const [setupNeeded, setSetupNeeded] = useState(false);
  const update = useMutation({
    mutationFn: (requireMfa: boolean) =>
      apiFetch(`/organizations/${organization?.id}`, { method: 'PATCH', json: { settings: { security: { requireMfa } } } }),
    onSuccess: (_d, requireMfa) => {
      setSetupNeeded(false);
      toast.success(requireMfa ? 'Two step verification is now required' : 'Two step verification is optional again');
      void queryClient.invalidateQueries({ queryKey: ['settings', 'organization'] });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'MFA_SETUP_REQUIRED') setSetupNeeded(true);
    },
  });
  if (!can('org:security:manage')) return null;
  const required = readRequireMfa(org.data?.settings);
  const err = update.error;
  return (
    <Section
      id="require-mfa"
      title="Require two step verification"
      description="Every member of this workspace must turn on two step verification. Members without it are asked to set it up before they can continue."
    >
      {org.isPending ? (
        <Skeleton className="h-6 w-60" />
      ) : (
        <label className="flex items-center gap-3 text-sm">
          <Switch
            checked={required}
            disabled={update.isPending || org.isError}
            onCheckedChange={(v) => update.mutate(v)}
            aria-label="Require two step verification for everyone"
          />
          {required ? 'Required for everyone in this workspace' : 'Optional'}
        </label>
      )}
      {setupNeeded || (!required && mine.data && !mine.data.enabled) ? (
        <BoxedListing tone="warning" heading={setupNeeded ? 'Turn it on for yourself first' : 'Your own account comes first'}>
          You can only require two step verification for the workspace once it is on for your own account, so you cannot
          lock yourself out. Set it up above, then come back to this switch.
        </BoxedListing>
      ) : null}
      {err && !(err instanceof ApiError && err.code === 'MFA_SETUP_REQUIRED') ? <FormError message={describeError(err)} /> : null}
      {org.isError ? <FormError message={describeError(org.error)} /> : null}
    </Section>
  );
}
