import { CampaignEditorPage } from '@/features/campaigns/editor/campaign-editor-page';

export const metadata = { title: 'Edit campaign' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CampaignEditorPage id={id} />;
}
