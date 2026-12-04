'use client';

import { Check, Search, Tags, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from '@/components/ui/menu';
import { useDebounced } from '@/hooks/use-debounced';
import { useUrlState } from '@/hooks/use-url-state';
import { useTags } from '../api';
import { OPT_IN_LABELS, OPT_IN_STATUSES } from '../types';

export function ContactsFilters() {
  const url = useUrlState();
  const tags = useTags();
  const [search, setSearch] = useState(url.get('q'));
  const debounced = useDebounced(search.trim(), 350);
  const urlSearch = url.get('q');
  const set = url.set;

  useEffect(() => {
    if (debounced !== urlSearch) set({ q: debounced });
  }, [debounced, urlSearch, set]);

  const selectedTags = url.get('tags').split(',').filter(Boolean);
  const toggleTag = (id: string) => {
    const next = selectedTags.includes(id) ? selectedTags.filter((t) => t !== id) : [...selectedTags, id];
    url.set({ tags: next.join(',') });
  };
  const active = ['q', 'tags', 'optIn', 'from', 'to'].some((k) => url.get(k));

  return (
    <div className="flex flex-wrap items-end gap-2 border-b border-rule px-4 py-3 lg:px-6">
      <label className="relative min-w-0 flex-1 basis-56">
        <span className="sr-only">Search contacts</span>
        <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-ink-muted" aria-hidden />
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, phone or email"
          className="pl-8"
          maxLength={120}
        />
      </label>
      <Menu>
        <MenuTrigger asChild>
          <Button aria-label="Filter by tag">
            <Tags /> Tags{selectedTags.length > 0 ? ` (${selectedTags.length})` : ''}
          </Button>
        </MenuTrigger>
        <MenuContent align="start" className="max-h-80 overflow-y-auto">
          <MenuLabel>Has any of these tags</MenuLabel>
          {tags.data?.length === 0 ? <p className="px-2 py-1.5 text-sm text-ink-muted">No tags yet</p> : null}
          {tags.data?.map((tag) => (
            <MenuItem
              key={tag.id}
              onSelect={(e) => {
                e.preventDefault();
                toggleTag(tag.id);
              }}
            >
              <span className="flex-1 truncate">{tag.name}</span>
              {selectedTags.includes(tag.id) ? <Check className="text-spot" aria-label="selected" /> : null}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
      <Select
        aria-label="Opt-in status"
        value={url.get('optIn')}
        onChange={(e) => url.set({ optIn: e.target.value })}
        className="w-auto"
      >
        <option value="">Any consent</option>
        {OPT_IN_STATUSES.map((s) => (
          <option key={s} value={s}>
            {OPT_IN_LABELS[s]}
          </option>
        ))}
      </Select>
      <fieldset className="flex min-w-0 flex-wrap items-center gap-1.5">
        <legend className="sr-only">Date range</legend>
        <Select aria-label="Date field" value={url.get('dateBy', 'created')} onChange={(e) => url.set({ dateBy: e.target.value })} className="w-auto">
          <option value="created">Added</option>
          <option value="updated">Updated</option>
        </Select>
        <Input type="date" aria-label="From date" value={url.get('from')} onChange={(e) => url.set({ from: e.target.value })} className="w-36 min-w-0 flex-1 sm:flex-none" />
        <span className="text-sm text-ink-muted">to</span>
        <Input type="date" aria-label="To date" value={url.get('to')} min={url.get('from') || undefined} onChange={(e) => url.set({ to: e.target.value })} className="w-36 min-w-0 flex-1 sm:flex-none" />
      </fieldset>
      {active ? (
        <Button
          variant="ghost"
          onClick={() => {
            setSearch('');
            url.set({ q: null, tags: null, optIn: null, from: null, to: null });
          }}
        >
          <X /> Clear
        </Button>
      ) : null}
    </div>
  );
}
