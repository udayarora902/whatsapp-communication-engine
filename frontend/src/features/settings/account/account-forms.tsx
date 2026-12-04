'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { publicApi } from '@/lib/auth/session-actions';
import { signOut as clearTokens } from '@/lib/auth/token-store';
import { Facts, FormError, Section } from '../shared/section';

const profileSchema = z.object({ fullName: z.string().trim().min(1, 'Enter your name').max(120, 'Use at most 120 characters') });

export function ProfileForm() {
  const { me, reload } = useAuth();
  const form = useForm({ resolver: zodResolver(profileSchema), values: { fullName: me?.fullName ?? '' } });
  const save = useMutation({
    mutationFn: (fullName: string) => apiFetch('/users/me', { method: 'PATCH', json: { fullName } }),
    onSuccess: async () => {
      await reload();
      toast.success('Name updated');
    },
  });
  return (
    <Section id="profile" title="Profile" description="Your name appears on replies, notes and the audit log.">
      <form onSubmit={form.handleSubmit((v) => save.mutate(v.fullName))} className="grid max-w-md gap-3" noValidate>
        <Field label="Full name" error={form.formState.errors.fullName?.message}>
          <Input autoComplete="name" {...form.register('fullName')} />
        </Field>
        <FormError message={save.error ? describeError(save.error) : null} />
        <div>
          <Button type="submit" variant="primary" loading={save.isPending} disabled={!form.formState.isDirty}>
            Save name
          </Button>
        </div>
      </form>
    </Section>
  );
}

export function EmailStatus() {
  const { me } = useAuth();
  const resend = useMutation({
    mutationFn: () => publicApi('/auth/verify-email/resend', { json: { email: me?.email } }),
    onSuccess: () => toast.success('Verification email sent. Check your inbox.'),
  });
  if (!me) return null;
  return (
    <Section id="email" title="Email">
      <Facts
        items={[
          ['Address', <span key="e" className="break-all">{me.email}</span>],
          ['Status', me.emailVerified ? <Badge key="s" tone="success">verified</Badge> : <Badge key="s" tone="warning">not verified</Badge>],
        ]}
      />
      {!me.emailVerified ? (
        <div className="grid gap-2">
          <p className="text-sm text-ink-soft">Verify your address so password resets and security alerts reach you.</p>
          <div>
            <Button size="sm" onClick={() => resend.mutate()} loading={resend.isPending} disabled={resend.isSuccess}>
              {resend.isSuccess ? 'Email sent' : 'Resend verification email'}
            </Button>
          </div>
          <FormError message={resend.error ? describeError(resend.error) : null} />
        </div>
      ) : null}
    </Section>
  );
}

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().min(10, 'Use at least 10 characters').max(128, 'Use at most 128 characters'),
    confirm: z.string(),
  })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'The passwords do not match' })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ['newPassword'], message: 'Choose a password you have not used here' });

export function ChangePasswordForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const form = useForm({ resolver: zodResolver(passwordSchema), defaultValues: { currentPassword: '', newPassword: '', confirm: '' } });
  const change = useMutation({
    mutationFn: (v: { currentPassword: string; newPassword: string }) =>
      apiFetch('/auth/change-password', { method: 'POST', json: v }),
    onSuccess: async () => {
      // The API revokes every refresh token of the account, this browser's included, so the
      // session cannot continue; sign out cleanly instead of failing on the next refresh.
      await clearTokens();
      queryClient.clear();
      toast.success('Password changed. Sign in with your new password.');
      router.replace('/login');
    },
  });
  const errors = form.formState.errors;
  return (
    <Section
      id="password"
      title="Password"
      description="Changing your password signs you out everywhere, on this device and every other session. You then sign in again with the new password."
    >
      <form
        onSubmit={form.handleSubmit((v) => change.mutate({ currentPassword: v.currentPassword, newPassword: v.newPassword }))}
        className="grid max-w-md gap-3"
        noValidate
      >
        <Field label="Current password" error={errors.currentPassword?.message}>
          <Input type="password" autoComplete="current-password" {...form.register('currentPassword')} />
        </Field>
        <Field label="New password" hint="At least 10 characters." error={errors.newPassword?.message}>
          <Input type="password" autoComplete="new-password" {...form.register('newPassword')} />
        </Field>
        <Field label="Confirm new password" error={errors.confirm?.message}>
          <Input type="password" autoComplete="new-password" {...form.register('confirm')} />
        </Field>
        <FormError message={change.error ? describeError(change.error) : null} />
        <div>
          <Button type="submit" variant="primary" loading={change.isPending}>
            Change password and sign out
          </Button>
        </div>
      </form>
    </Section>
  );
}
