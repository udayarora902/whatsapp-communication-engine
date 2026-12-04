'use client';

import { Suspense } from 'react';
import { PageHeader } from '@/components/ui/page-header';
import { SkeletonRows } from '@/components/ui/states';
import { AuditLog } from '@/features/settings/privacy/audit-log';
import { Gate, SettingsBody } from '@/features/settings/shared/section';

export default function AuditSettingsPage() {
  return (
    <>
      <PageHeader title="Audit log" description="Who changed what in this workspace, newest first." />
      <Gate all={['audit:read']}>
        <SettingsBody>
          <Suspense fallback={<SkeletonRows rows={8} />}>
            <AuditLog />
          </Suspense>
        </SettingsBody>
      </Gate>
    </>
  );
}
