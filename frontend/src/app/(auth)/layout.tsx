import type { ReactNode } from 'react';

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_28rem]">
      <aside className="hidden flex-col justify-between bg-rail p-10 text-rail-text lg:flex">
        <span className="run-in text-2xl text-sheet">WhatsApp Communication Engine</span>
        <div className="grid max-w-md gap-3">
          <p className="text-2xl font-semibold leading-snug text-sheet">
            WhatsApp campaigns, a shared inbox and commerce automations, with revenue attributed to each.
          </p>
          <p className="text-sm">Built on the official WhatsApp Business Platform.</p>
        </div>
        <span className="text-2xs">Sample product, no customer data shown.</span>
      </aside>
      <main className="flex items-center justify-center bg-sheet px-6 py-10">
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  );
}
