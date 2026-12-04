'use client';

import { PageHeader } from '@/components/ui/page-header';
import { Gate, SettingsBody } from '@/features/settings/shared/section';
import { SsoConnections } from '@/features/settings/sso/connections';

export default function SsoSettingsPage() {
  return (
    <>
      <PageHeader title="Single sign on" description="Let your team sign in with your company identity provider, and optionally require it." />
      <Gate all={['sso:manage']}>
        <SettingsBody>
          <SsoConnections />
        </SettingsBody>
      </Gate>
    </>
  );
}
