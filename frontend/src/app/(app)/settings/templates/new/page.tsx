'use client';

import Link from 'next/link';
import { PageHeader } from '@/components/ui/page-header';
import { NoAccess } from '@/features/channels/shared';
import { TemplateForm } from '@/features/channels/templates/template-form';
import { useAuth } from '@/lib/auth/auth-context';

export default function NewTemplatePage() {
  const { can } = useAuth();
  return (
    <div className="grid gap-6 pb-10">
      <PageHeader
        title="New template"
        description="Meta reviews every template, usually within minutes. Variables need example values so reviewers can read the message."
        actions={<Link href="/settings/templates" className="text-sm text-spot underline">All templates</Link>}
      />
      {can('templates:manage') ? <TemplateForm /> : <NoAccess what="creating templates" />}
    </div>
  );
}
