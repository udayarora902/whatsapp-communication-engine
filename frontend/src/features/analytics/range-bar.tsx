'use client';

import { Download } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '@/components/ui/menu';
import { useChannels } from '@/features/channels/api';
import { toastError } from '@/features/channels/shared';
import { useAuth } from '@/lib/auth/auth-context';
import { downloadFile } from './download';
import { shiftDays, type AnalyticsRange } from './use-range';

const PRESETS = [7, 30, 90];
const REPORTS: Array<['overview' | 'campaigns' | 'agents', string]> = [['overview', 'Overview'], ['campaigns', 'Campaigns'], ['agents', 'Agents']];

type SetUrl = (updates: Record<string, string | null>, opts?: { resetPage?: boolean }) => void;

export function RangeBar({ range, today, set }: { range: AnalyticsRange; today: string; set: SetUrl }) {
  const { can } = useAuth();
  const channels = useChannels(can('channels:read'));
  const [exporting, setExporting] = useState<string | null>(null);
  const preset = PRESETS.find((d) => range.to === today && range.from === shiftDays(today, -(d - 1)));

  const exportReport = async (report: string) => {
    setExporting(report);
    const params = new URLSearchParams({ report, format: 'csv', from: range.fromIso, to: range.toIso });
    if (range.channelId) params.set('channelId', range.channelId);
    try {
      await downloadFile(`/analytics/export?${params}`, `${report}-${range.from}-${range.to}.csv`);
    } catch (e) {
      toastError(e);
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Report filters">
      <Select
        aria-label="Period"
        className="w-40"
        value={preset ? String(preset) : 'custom'}
        onChange={(e) => e.target.value !== 'custom' && set({ from: shiftDays(today, -(Number(e.target.value) - 1)), to: today })}
      >
        {PRESETS.map((d) => <option key={d} value={d}>Last {d} days</option>)}
        <option value="custom">Custom range</option>
      </Select>
      <label className="grid gap-0.5 text-2xs text-ink-muted">
        From
        <Input type="date" aria-label="From date" className="w-38" value={range.from} max={range.to} onChange={(e) => e.target.value && set({ from: e.target.value })} />
      </label>
      <label className="grid gap-0.5 text-2xs text-ink-muted">
        To
        <Input type="date" aria-label="To date" className="w-38" value={range.to} min={range.from} max={today} onChange={(e) => e.target.value && set({ to: e.target.value })} />
      </label>
      {(channels.data?.length ?? 0) > 0 ? (
        <Select aria-label="Channel" className="w-44" value={range.channelId} onChange={(e) => set({ channel: e.target.value || null })}>
          <option value="">All numbers</option>
          {channels.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      ) : null}
      {can('analytics:export') ? (
        <Menu>
          <MenuTrigger asChild>
            <Button className="ml-auto" loading={!!exporting}><Download />Export CSV</Button>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuLabel>Download for this period</MenuLabel>
            {REPORTS.map(([key, label]) => (
              <MenuItem key={key} onSelect={() => void exportReport(key)}>{label}</MenuItem>
            ))}
          </MenuContent>
        </Menu>
      ) : null}
    </div>
  );
}
