'use client';

import Link from 'next/link';
import { Suspense } from 'react';
import { buttonVariants } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { SkeletonRows } from '@/components/ui/states';
import { TemplateList } from '@/features/channels/templates/template-list';
import { useAuth } from '@/lib/auth/auth-context';

export default function TemplatesPage() {
  const { can } = useAuth();
  return (
    <div className="grid gap-4 pb-10">
      <PageHeader
        title="Message templates"
        description="Templates approved by Meta for campaigns and for messages outside the 24 hour service window."
        actions={can('templates:manage') ? <Link href="/settings/templates/new" className={buttonVariants({ variant: 'primary' })}>New template</Link> : null}
      />
      <Suspense fallback={<SkeletonRows />}>
        <TemplateList />
      </Suspense>
    </div>
  );
}
