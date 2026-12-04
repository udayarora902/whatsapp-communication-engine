import { BuilderPage } from '@/features/automations/builder/builder-page';

export const metadata = { title: 'Automation builder' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <BuilderPage id={id} />;
}
