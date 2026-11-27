'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { describeError } from '@/lib/api/client';
import { sessionAction } from '@/lib/auth/session-actions';
import { AuthCard } from '../auth-card';

const schema = z.object({
  fullName: z.string().trim().min(1, 'Enter your name').max(120),
  organizationName: z.string().trim().min(2, 'Enter your company or brand name').max(120),
  email: z.string().trim().email('Enter a valid work email'),
  password: z.string().min(10, 'Use at least 10 characters').max(128),
});
type Values = z.infer<typeof schema>;

export default function RegisterPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { fullName: '', organizationName: '', email: '', password: '' } });
  const errors = form.formState.errors;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await sessionAction('register', values);
      const next = new URLSearchParams(window.location.search).get('next');
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/?welcome=1');
    } catch (e) {
      setError(describeError(e));
    }
  });

  return (
    <AuthCard
      title="Create your workspace"
      description="A 14 day trial starts on the Starter plan. No card needed."
      footer={<>Already have an account? <Link href="/login" className="font-medium text-spot hover:underline">Sign in</Link></>}
    >
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        {error ? <p role="alert" className="border border-critical/40 bg-critical-tint px-3 py-2 text-sm text-critical">{error}</p> : null}
        <Field label="Your name" error={errors.fullName?.message}>
          <Input autoComplete="name" autoFocus {...form.register('fullName')} />
        </Field>
        <Field label="Company or brand" error={errors.organizationName?.message}>
          <Input autoComplete="organization" {...form.register('organizationName')} />
        </Field>
        <Field label="Work email" error={errors.email?.message}>
          <Input type="email" autoComplete="email" {...form.register('email')} />
        </Field>
        <Field label="Password" hint="At least 10 characters." error={errors.password?.message}>
          <Input type="password" autoComplete="new-password" {...form.register('password')} />
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={form.formState.isSubmitting}>Create workspace</Button>
      </form>
    </AuthCard>
  );
}
