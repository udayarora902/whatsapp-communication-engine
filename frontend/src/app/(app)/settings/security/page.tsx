'use client';

import { PageHeader } from '@/components/ui/page-header';
import { MfaPanel } from '@/features/settings/security/mfa-panel';
import { RequireMfaToggle } from '@/features/settings/security/require-mfa';
import { SessionsList } from '@/features/settings/security/sessions';
import { SettingsBody } from '@/features/settings/shared/section';

export default function SecuritySettingsPage() {
  return (
    <>
      <PageHeader title="Security" description="Two step verification and the devices signed in to your account." />
      <SettingsBody>
        <MfaPanel />
        <SessionsList />
        <RequireMfaToggle />
      </SettingsBody>
    </>
  );
}
