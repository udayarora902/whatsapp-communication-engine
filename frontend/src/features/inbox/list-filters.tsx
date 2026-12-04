'use client';

import { useQuery } from '@tanstack/react-query';
import { Search, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { useDebounced } from '@/hooks/use-debounced';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/utils';
import { fetchChannels, fetchLabels, fetchTeams, type InboxFilters } from './api';

type SetFilters = (updates: Record<string, string | null>) => void;

function SearchBox({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const [q, setQ] = useState(value);
  const [seen, setSeen] = useState(value);
  const debounced = useDebounced(q, 300);
  // The URL can change underneath (clear filters, back button); follow it.
  if (value !== seen) {
    setSeen(value);
    if (value !== debounced) setQ(value);
  }
  // Only a settled value is pushed, so a stale debounce never overwrites an external change.
  useEffect(() => {
    if (debounced === q && debounced.trim() !== value.trim()) onChange(debounced.trim());
  }, [debounced, q, value, onChange]);
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-ink-muted" aria-hidden />
      <Input
        type="search"
        value={q}
        maxLength={120}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search name, phone or email"
        aria-label="Search conversations"
        className="pl-8"
      />
    </div>
  );
}

function FilterSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="grid min-w-0 gap-0.5">
      <span className="label-caps">{label}</span>
      <Select value={value} onChange={(e) => onChange(e.target.value)} className="h-7 text-sm">
        {children}
      </Select>
    </label>
  );
}

export function ListFilters({ filters, set, onClear, active }: { filters: InboxFilters; set: SetFilters; onClear: () => void; active: boolean }) {
  const { can } = useAuth();
  const secondary = Boolean(filters.team || filters.channel || filters.label || filters.priority || filters.unread || filters.ai);
  const [open, setOpen] = useState(secondary);
  const teams = useQuery({ queryKey: ['inbox', 'teams'], queryFn: fetchTeams, enabled: open, staleTime: 300_000 });
  const labels = useQuery({ queryKey: ['inbox', 'labels'], queryFn: fetchLabels, enabled: open, staleTime: 300_000 });
  const channels = useQuery({ queryKey: ['channels'], queryFn: fetchChannels, enabled: open && can('channels:read'), staleTime: 300_000 });

  return (
    <div className="grid gap-2 border-b border-rule px-3 pb-3 pt-3">
      <SearchBox value={filters.q} onChange={(q) => set({ q: q || null })} />
      <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
        <FilterSelect label="Status" value={filters.status} onChange={(v) => set({ status: v === 'OPEN' ? null : v })}>
          <option value="OPEN">Open</option>
          <option value="PENDING">Pending</option>
          <option value="SNOOZED">Snoozed</option>
          <option value="RESOLVED">Resolved</option>
          <option value="ALL">All</option>
        </FilterSelect>
        <FilterSelect label="Assigned" value={filters.assignee} onChange={(v) => set({ assignee: v === 'any' ? null : v })}>
          <option value="any">Anyone</option>
          <option value="me">Me</option>
          <option value="unassigned">Unassigned</option>
        </FilterSelect>
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={open}
          aria-controls="inbox-more-filters"
          onClick={() => setOpen((v) => !v)}
          className={cn(secondary && 'text-spot')}
          aria-label={open ? 'Hide more filters' : 'Show more filters'}
        >
          <SlidersHorizontal />
        </Button>
      </div>
      {open ? (
        <div id="inbox-more-filters" className="grid grid-cols-2 gap-2">
          <FilterSelect label="Team" value={filters.team} onChange={(v) => set({ team: v || null })}>
            <option value="">Any team</option>
            {teams.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </FilterSelect>
          {can('channels:read') ? (
            <FilterSelect label="Number" value={filters.channel} onChange={(v) => set({ channel: v || null })}>
              <option value="">Any number</option>
              {channels.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </FilterSelect>
          ) : null}
          <FilterSelect label="Label" value={filters.label} onChange={(v) => set({ label: v || null })}>
            <option value="">Any label</option>
            {labels.data?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </FilterSelect>
          <FilterSelect label="Priority" value={filters.priority} onChange={(v) => set({ priority: v || null })}>
            <option value="">Any priority</option>
            <option value="URGENT">Urgent</option>
            <option value="HIGH">High</option>
            <option value="NORMAL">Normal</option>
            <option value="LOW">Low</option>
          </FilterSelect>
          <FilterSelect label="AI agent" value={filters.ai} onChange={(v) => set({ ai: v || null })}>
            <option value="">Any</option>
            <option value="yes">Handled by AI</option>
            <option value="no">Handled by people</option>
          </FilterSelect>
          <label className="flex items-center gap-2 self-end pb-1 text-sm">
            <input
              type="checkbox"
              checked={filters.unread}
              onChange={(e) => set({ unread: e.target.checked ? '1' : null })}
              className="size-4 accent-[var(--color-spot)]"
            />
            Unread only
          </label>
        </div>
      ) : null}
      {active ? (
        <Button size="sm" variant="link" onClick={onClear} className="justify-self-start text-sm">
          Clear filters
        </Button>
      ) : null}
    </div>
  );
}
