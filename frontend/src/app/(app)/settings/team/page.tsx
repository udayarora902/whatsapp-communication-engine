'use client';

import { UserPlus } from 'lucide-react';
import { Suspense, useState } from 'react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { SkeletonRows } from '@/components/ui/states';
import { Gate, Section, SettingsBody } from '@/features/settings/shared/section';
import { InviteSheet, PendingInvitations } from '@/features/settings/team/invite';
import { MembersTable } from '@/features/settings/team/members-table';
import { useAuth } from '@/lib/auth/auth-context';

export default function TeamSettingsPage() {
  const { can } = useAuth();
  const [inviting, setInviting] = useState(false);
  return (
    <>
      <PageHeader
        title="Team"
        description="Who works in this workspace, their role and whether they are available for conversations."
        actions={
          can('members:manage') ? (
            <Button variant="primary" onClick={() => setInviting(true)}>
              <UserPlus /> Invite teammate
            </Button>
          ) : null
        }
      />
      <Gate all={['members:read']}>
        <SettingsBody>
          <PendingInvitations />
          <Section id="members" title="Members">
            <Suspense fallback={<SkeletonRows rows={4} />}>
              <MembersTable />
            </Suspense>
          </Section>
        </SettingsBody>
        <InviteSheet open={inviting} onOpenChange={setInviting} />
      </Gate>
    </>
  );
}
