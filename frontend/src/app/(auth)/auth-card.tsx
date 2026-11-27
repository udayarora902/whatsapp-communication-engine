import type { ReactNode } from 'react';

export function AuthCard({ title, description, children, footer }: { title: string; description?: ReactNode; children?: ReactNode; footer?: ReactNode }) {
  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <span className="run-in text-xl lg:hidden">WhatsApp Communication Engine</span>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description ? <p className="text-sm text-ink-soft">{description}</p> : null}
      </div>
      {children}
      {footer ? <div className="text-sm text-ink-soft">{footer}</div> : null}
    </div>
  );
}
