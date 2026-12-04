'use client';

import { PageHeader } from '@/components/ui/page-header';
import { PrivacyRequests } from '@/features/settings/privacy/requests';
import { RetentionSettings } from '@/features/settings/privacy/retention';
import { Gate, SettingsBody } from '@/features/settings/shared/section';
import { useAuth } from '@/lib/auth/auth-context';

export default function PrivacySettingsPage() {
  const { can } = useAuth();
  return (
    <>
      <PageHeader title="Data and privacy" description="How long customer messages are kept, and requests to export or erase a person's data." />
      <Gate any={['org:security:manage', 'contacts:export']}>
        <SettingsBody>
          {can('org:security:manage') ? <RetentionSettings /> : null}
          {can('contacts:export') ? <PrivacyRequests /> : null}
        </SettingsBody>
      </Gate>
    </>
  );
}
