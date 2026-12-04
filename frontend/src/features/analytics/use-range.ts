'use client';

import { useState } from 'react';
import { useUrlState } from '@/hooks/use-url-state';

export interface AnalyticsRange {
  from: string; // YYYY-MM-DD, inclusive, local day
  to: string; // YYYY-MM-DD, inclusive, local day
  fromIso: string;
  toIso: string; // exclusive: the start of the day after `to`
  channelId: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function dayString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function shiftDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() + n);
  return dayString(d);
}

// The range lives in the URL as whole local days (from, to) so links are shareable and the query
// keys stay stable; invalid or reversed values fall back to the last 30 days.
export function useAnalyticsRange() {
  const url = useUrlState();
  const [today] = useState(() => dayString(new Date()));
  let to = url.get('to');
  let from = url.get('from');
  if (!DAY.test(to) || to > today) to = today;
  if (!DAY.test(from) || from > to) from = shiftDays(to, -29);
  if (new Date(`${to}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime() > 365 * 86_400_000) from = shiftDays(to, -365);
  const range: AnalyticsRange = {
    from,
    to,
    fromIso: new Date(`${from}T00:00:00`).toISOString(),
    toIso: new Date(`${shiftDays(to, 1)}T00:00:00`).toISOString(),
    channelId: url.get('channel'),
  };
  return { range, today, set: url.set };
}
