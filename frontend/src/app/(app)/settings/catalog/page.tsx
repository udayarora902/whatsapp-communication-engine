'use client';

import { PageHeader } from '@/components/ui/page-header';
import { CatalogList } from '@/features/channels/catalog/catalog-list';

export default function CatalogPage() {
  return (
    <div className="grid gap-2 pb-10">
      <PageHeader title="Catalog" description="Products for catalog messages, carousels and cart recovery, imported from Shopify or managed here." />
      <CatalogList />
    </div>
  );
}
