'use client';

import { useParams } from 'next/navigation';
import { CatalogDetail } from '@/features/channels/catalog/catalog-detail';

export default function CatalogDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <CatalogDetail id={id} />;
}
