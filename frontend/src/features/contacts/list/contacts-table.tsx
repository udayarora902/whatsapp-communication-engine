'use client';

import Link from 'next/link';
import { SortableTh, Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { OptInBadge, TagChip } from '../shared';
import { contactName, type Contact } from '../types';

export type SortKey = 'createdAt' | 'fullName' | 'lastMessageAt' | 'updatedAt';

interface Props {
  items: Contact[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  onToggleAll: (checked: boolean) => void;
  selectable: boolean;
  sortBy: SortKey;
  sortOrder: 'asc' | 'desc';
  onSort: (key: SortKey) => void;
}

const checkbox = 'size-4 accent-[var(--color-spot)]';

export function ContactsTable({ items, selected, onToggle, onToggleAll, selectable, sortBy, sortOrder, onSort }: Props) {
  const allChecked = items.length > 0 && items.every((c) => selected.has(c.id));
  return (
    <Table className="table-fixed">
      <THead>
        <tr>
          {selectable ? (
            <Th className="w-10 pr-0">
              <input
                type="checkbox"
                className={checkbox}
                aria-label="Select all on this page"
                checked={allChecked}
                onChange={(e) => onToggleAll(e.target.checked)}
              />
            </Th>
          ) : null}
          <SortableTh label="Name" active={sortBy === 'fullName'} direction={sortOrder} onSort={() => onSort('fullName')} className="w-[34%] md:w-[26%]" />
          <Th className="w-36">Phone</Th>
          <Th className="w-28">Consent</Th>
          <Th className="hidden lg:table-cell">Tags</Th>
          <SortableTh label="Last message" active={sortBy === 'lastMessageAt'} direction={sortOrder} onSort={() => onSort('lastMessageAt')} className="hidden w-32 text-right md:table-cell" />
          <SortableTh label="Added" active={sortBy === 'createdAt'} direction={sortOrder} onSort={() => onSort('createdAt')} className="hidden w-32 text-right sm:table-cell" />
        </tr>
      </THead>
      <TBody>
        {items.map((c) => (
          <Tr key={c.id} className={selected.has(c.id) ? 'bg-spot-tint/50 hover:bg-spot-tint/60' : undefined}>
            {selectable ? (
              <Td className="pr-0">
                <input
                  type="checkbox"
                  className={checkbox}
                  aria-label={`Select ${contactName(c)}`}
                  checked={selected.has(c.id)}
                  onChange={() => onToggle(c.id)}
                />
              </Td>
            ) : null}
            <Td className="min-w-0">
              <Link href={`/contacts/${c.id}`} className="run-in block truncate text-ink hover:text-spot hover:underline" title={contactName(c)}>
                {contactName(c)}
              </Link>
              {c.email ? <span className="block truncate text-2xs text-ink-muted">{c.email}</span> : null}
            </Td>
            <Td className="truncate tabular-nums text-ink-soft">{c.phoneE164}</Td>
            <Td>
              <OptInBadge status={c.optInStatus} />
            </Td>
            <Td className="hidden lg:table-cell">
              <div className="flex flex-wrap gap-1 overflow-hidden">
                {c.tags.slice(0, 3).map((t) => (
                  <TagChip key={t.id} tag={t} />
                ))}
                {c.tags.length > 3 ? <span className="text-2xs text-ink-muted">+{c.tags.length - 3}</span> : null}
              </div>
            </Td>
            <Td className="hidden text-right tabular-nums text-ink-soft md:table-cell" title={formatDateTime(c.lastMessageAt)}>
              {c.lastMessageAt ? formatRelative(c.lastMessageAt) : 'never'}
            </Td>
            <Td className="hidden text-right tabular-nums text-ink-soft sm:table-cell" title={formatDateTime(c.createdAt)}>
              {formatRelative(c.createdAt)}
            </Td>
          </Tr>
        ))}
      </TBody>
    </Table>
  );
}
