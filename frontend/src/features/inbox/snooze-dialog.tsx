'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

function at(daysAhead: number, hour: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  d.setHours(hour, 0, 0, 0);
  return d;
}

function nextMonday(): Date {
  const d = at(1, 9);
  while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
  return d;
}

const PRESETS: Array<{ label: string; when: () => Date }> = [
  { label: 'In 1 hour', when: () => new Date(Date.now() + 3_600_000) },
  { label: 'In 3 hours', when: () => new Date(Date.now() + 3 * 3_600_000) },
  { label: 'Tomorrow at 9:00', when: () => at(1, 9) },
  { label: 'Monday at 9:00', when: nextMonday },
];

// Snoozing hides the conversation until the chosen time; a customer reply wakes it earlier.
export function SnoozeDialog({
  open,
  onOpenChange,
  onSnooze,
  pending,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSnooze: (until: Date) => void;
  pending: boolean;
}) {
  const [custom, setCustom] = useState('');
  const [error, setError] = useState<string | undefined>();

  const submitCustom = () => {
    const when = new Date(custom);
    if (!custom || Number.isNaN(when.getTime())) return setError('Pick a date and time.');
    if (when.getTime() <= Date.now() + 60_000) return setError('Pick a time in the future.');
    setError(undefined);
    onSnooze(when);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Snooze conversation" description="It leaves the open list and comes back at the time you pick, or sooner if the customer writes.">
      <div className="grid grid-cols-2 gap-2">
        {PRESETS.map((p) => (
          <Button key={p.label} onClick={() => onSnooze(p.when())} disabled={pending}>
            {p.label}
          </Button>
        ))}
      </div>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submitCustom();
        }}
      >
        <Field label="Until" error={error} className="flex-1">
          <Input type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" loading={pending} className={error ? 'mb-5' : undefined}>
          Snooze
        </Button>
      </form>
    </Dialog>
  );
}
