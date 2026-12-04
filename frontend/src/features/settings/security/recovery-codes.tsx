'use client';

import { Download } from 'lucide-react';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { Button } from '@/components/ui/button';
import { CopyButton } from '../shared/secret';

// Recovery codes are returned once. They stay on screen until the person says they stored them.
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  function download() {
    const text = `WhatsApp Communication Engine recovery codes\nEach code works once. Keep them somewhere safe.\n\n${codes.join('\n')}\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'whatsapp-communication-engine-recovery-codes.txt';
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <BoxedListing tone="warning" heading="Copy now, it will not be shown again">
      <div className="grid gap-3">
        <p>
          These recovery codes sign you in if you lose your authenticator. Each works once. Save them now; this is the
          only time they are shown.
        </p>
        <ol data-testid="recovery-codes" className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-sm sm:grid-cols-3">
          {codes.map((code) => (
            <li key={code} className="select-all">
              {code}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <CopyButton value={codes.join('\n')} label="Copy codes" />
          <Button size="sm" onClick={download}>
            <Download aria-hidden /> Download .txt
          </Button>
          <Button size="sm" variant="primary" onClick={onDone}>
            I have saved them
          </Button>
        </div>
      </div>
    </BoxedListing>
  );
}
