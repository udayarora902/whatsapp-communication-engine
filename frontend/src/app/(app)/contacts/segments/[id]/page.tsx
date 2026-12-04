import { SegmentEditor } from '@/features/contacts/segments/segment-editor';

export const metadata = { title: 'Segment' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SegmentEditor id={id} />;
}
