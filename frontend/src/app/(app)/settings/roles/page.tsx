'use client';

import { PageHeader } from '@/components/ui/page-header';
import { Gate, SettingsBody } from '@/features/settings/shared/section';
import { RolesList } from '@/features/settings/team/roles-list';

export default function RolesSettingsPage() {
  return (
    <>
      <PageHeader title="Roles" description="A role is a named set of permissions. Every member has exactly one." />
      <Gate all={['members:read']}>
        <SettingsBody>
          <RolesList />
        </SettingsBody>
      </Gate>
    </>
  );
}
