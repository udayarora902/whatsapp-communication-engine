import { Suspense } from 'react';
import { SkeletonRows } from '@/components/ui/states';
import { ContactsPage } from '@/features/contacts/list/contacts-page';

export const metadata = { title: 'Contacts' };

// URL driven filters read search params, which need a suspense boundary in a static build.
export default function Page() {
  return (
    <Suspense fallback={<SkeletonRows rows={8} />}>
      <ContactsPage />
    </Suspense>
  );
}
