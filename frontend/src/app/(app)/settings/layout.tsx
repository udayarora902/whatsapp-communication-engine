import type { ReactNode } from 'react';
import { SettingsNav } from '@/features/settings/settings-nav';

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col lg:h-full lg:flex-row">
      <SettingsNav />
      <div className="min-w-0 flex-1 lg:overflow-y-auto">{children}</div>
    </div>
  );
}
