'use client';

import Link from 'next/link';
import { PageHeader } from '@/components/ui/page-header';
import { EmbeddedSignup } from '@/features/channels/connect/embedded-signup';
import { EvolutionConnect, useEvolutionAllowed } from '@/features/channels/connect/evolution';
import { ManualMetaForm, MockChannelForm } from '@/features/channels/connect/manual-forms';
import { NoAccess, Section } from '@/features/channels/shared';
import { useAuth } from '@/lib/auth/auth-context';

export default function ConnectChannelPage() {
  const { can } = useAuth();
  const evolution = useEvolutionAllowed();
  return (
    <div className="grid gap-6 pb-10">
      <PageHeader
        title="Connect WhatsApp"
        description="Connect a WhatsApp Business number through Meta. Messages, campaigns and the inbox use this number."
        actions={<Link href="/settings/channels" className="text-sm text-spot underline">Back to channels</Link>}
      />
      {!can('channels:manage') ? (
        <NoAccess what="connecting channels" />
      ) : (
        <div className="grid max-w-3xl gap-8 px-6">
          <Section title="Meta Embedded Signup">
            <EmbeddedSignup />
          </Section>
          <Section title="Enter Cloud API details manually">
            <ManualMetaForm />
          </Section>
          {evolution ? (
            <Section title="Evolution (unofficial)">
              <EvolutionConnect />
            </Section>
          ) : null}
          <details className="group border-t border-rule pt-3">
            <summary className="label-caps cursor-pointer select-none hover:text-ink">Development</summary>
            <div className="mt-3">
              <MockChannelForm />
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
