'use client';

import { PageHeader } from '@/components/ui/page-header';
import { NotificationPreferences } from '@/features/settings/notifications/preferences';
import { Gate, SettingsBody } from '@/features/settings/shared/section';

export default function NotificationSettingsPage() {
  return (
    <>
      <PageHeader title="Notifications" description="What WhatsApp Communication Engine emails you about in this workspace." />
      <Gate all={['org:read']}>
        <SettingsBody>
          <NotificationPreferences />
        </SettingsBody>
      </Gate>
    </>
  );
}
