'use client';

import { DevelopersHeader } from '@/features/settings/developers/dev-header';
import { Webhooks } from '@/features/settings/developers/webhooks';
import { Gate, SettingsBody } from '@/features/settings/shared/section';

export default function WebhooksPage() {
  return (
    <>
      <DevelopersHeader />
      <Gate all={['webhooks:manage']}>
        <SettingsBody>
          <Webhooks />
        </SettingsBody>
      </Gate>
    </>
  );
}
