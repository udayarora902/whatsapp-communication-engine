'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { apiFetch, describeError } from '@/lib/api/client';
import { storeOrganizationId } from '@/lib/auth/token-store';

export default function OnboardingPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) return setError('Enter at least 2 characters');
    setPending(true);
    setError(null);
    try {
      const org = await apiFetch<{ id: string }>('/organizations', { method: 'POST', json: { name: name.trim() } });
      storeOrganizationId(org.id);
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      router.replace('/');
    } catch (err) {
      setError(describeError(err));
      setPending(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-sheet px-6">
      <form onSubmit={submit} className="grid w-full max-w-sm gap-5" noValidate>
        <div className="grid gap-1">
          <span className="run-in text-xl">WhatsApp Communication Engine</span>
          <h1 className="text-2xl font-semibold tracking-tight">Create a workspace</h1>
          <p className="text-sm text-ink-soft">A workspace holds one brand: its WhatsApp numbers, contacts, team and billing.</p>
        </div>
        <Field label="Brand or company name" error={error ?? undefined}>
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={pending}>Create workspace</Button>
      </form>
    </main>
  );
}
