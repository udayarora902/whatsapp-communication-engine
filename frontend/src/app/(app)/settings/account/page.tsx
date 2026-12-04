'use client';

import { PageHeader } from '@/components/ui/page-header';
import { ChangePasswordForm, EmailStatus, ProfileForm } from '@/features/settings/account/account-forms';
import { SettingsBody } from '@/features/settings/shared/section';

export default function AccountSettingsPage() {
  return (
    <>
      <PageHeader title="Account" description="Your own profile and sign in details. They apply in every workspace you belong to." />
      <SettingsBody>
        <ProfileForm />
        <EmailStatus />
        <ChangePasswordForm />
      </SettingsBody>
    </>
  );
}
