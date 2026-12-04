import type { ReactNode } from 'react';

// One numbered step of the editor. Steps sit on one page under hairlines, so the whole campaign can
// be read top to bottom before it is sent.
export function Step({ n, title, hint, children, aside }: { n: number; title: string; hint?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  const id = `step-${n}`;
  return (
    <section aria-labelledby={id} className="grid gap-3 border-t border-rule-strong pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id} className="run-in text-base uppercase tracking-wide">
          <span className="mr-2 tabular-nums text-ink-muted">{n}</span>
          {title}
        </h2>
        {aside}
      </div>
      {hint ? <p className="-mt-1 max-w-[65ch] text-sm text-ink-soft">{hint}</p> : null}
      {children}
    </section>
  );
}

export function ErrorText({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-2xs font-medium text-critical">
      {message}
    </p>
  );
}
