'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { ApiKeys } from '@/features/settings/developers/api-keys';
import { DevelopersHeader } from '@/features/settings/developers/dev-header';
import { Gate, SettingsBody } from '@/features/settings/shared/section';
import { useAuth } from '@/lib/auth/auth-context';

export default function DevelopersPage() {
  const { can } = useAuth();
  const router = useRouter();
  const webhooksOnly = !can('api_keys:manage') && can('webhooks:manage');
  useEffect(() => {
    if (webhooksOnly) router.replace('/settings/developers/webhooks');
  }, [webhooksOnly, router]);
  return (
    <>
      <DevelopersHeader />
      <Gate all={['api_keys:manage']}>
        <SettingsBody>
          <ApiKeys />
        </SettingsBody>
      </Gate>
    </>
  );
}
