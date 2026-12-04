'use client';

import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { BoxedListing } from '@/components/ui/boxed-listing';

export function CopyButton({ value, label = 'Copy', size = 'sm' }: { value: string; label?: string; size?: 'sm' | 'md' }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard can be blocked (insecure origin, permissions); the value stays selectable.
      setCopied(false);
    }
  }
  return (
    <Button size={size} onClick={copy} aria-label={copied ? 'Copied' : `${label}`}>
      {copied ? <Check /> : <Copy />}
      {copied ? 'Copied' : label}
    </Button>
  );
}

// A secret the server returns once. It is a boxed listing because it needs the person now: if they
// leave without copying it there is no way to see it again.
export function SecretOnce({ label, value, onDone }: { label: string; value: string; onDone?: () => void }) {
  return (
    <BoxedListing tone="warning" heading="Copy now, it will not be shown again">
      <div className="grid gap-2">
        <p>{label} Store it somewhere safe, such as your secrets manager.</p>
        <div className="flex flex-wrap items-center gap-2">
          <code
            data-testid="secret-value"
            className="min-w-0 flex-1 select-all break-all rounded-control border border-rule bg-sheet px-2 py-1.5 font-mono text-sm"
          >
            {value}
          </code>
          <CopyButton value={value} />
          {onDone ? (
            <Button size="sm" variant="ghost" onClick={onDone}>
              I have stored it
            </Button>
          ) : null}
        </div>
      </div>
    </BoxedListing>
  );
}
