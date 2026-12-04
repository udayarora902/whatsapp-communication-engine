'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { fetchBlob, saveBlob } from '@/features/analytics/download';
import type { EntryLink } from './api';

// The QR endpoint needs the bearer token, so the SVG is fetched as a blob and shown through an
// object URL in an <img>, which also keeps any markup in the file from running as script.
export function QrPreview({ link }: { link: EntryLink }) {
  const qr = useQuery({
    queryKey: ['growth', 'links', link.id, 'qr'],
    queryFn: async () => (await fetchBlob(`/growth/links/${link.id}/qr.svg?target=short`)).blob,
    staleTime: 300_000,
  });
  const src = useMemo(() => (qr.data ? URL.createObjectURL(qr.data) : null), [qr.data]);
  useEffect(() => () => {
    if (src) URL.revokeObjectURL(src);
  }, [src]);

  if (qr.isPending) return <Skeleton className="size-48" />;
  if (qr.isError) return <ErrorState error={qr.error} onRetry={() => qr.refetch()} />;
  return (
    <div className="grid justify-items-start gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src ?? ''} alt={`QR code for ${link.name}, opens ${link.shortUrl}`} data-testid="entry-link-qr" className="size-48 border border-rule bg-sheet p-2" />
      <Button size="sm" onClick={() => saveBlob(qr.data, `${link.slug}-qr.svg`)}>Download SVG</Button>
    </div>
  );
}
