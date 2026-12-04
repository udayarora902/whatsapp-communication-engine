import Link from 'next/link';
import { StatusBadge } from '@/components/ui/badge';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { formatDateTime, formatMoneyMinor, formatNumber, formatPercent } from '@/lib/utils';
import { revenueMinor, type Campaign } from '../types';

function when(c: Campaign): string {
  if (c.status === 'SCHEDULED' && c.scheduledAt) return `Sends ${formatDateTime(c.scheduledAt)}`;
  if (c.completedAt) return `Finished ${formatDateTime(c.completedAt)}`;
  if (c.startedAt) return `Started ${formatDateTime(c.startedAt)}`;
  return `Created ${formatDateTime(c.createdAt)}`;
}

// Counts sit in right aligned tabular columns; rates ride under their count in muted type so the
// column rhythm holds without a second row of headers.
export function CampaignsTable({ items }: { items: Campaign[] }) {
  return (
    <Table className="min-w-[44rem] table-fixed">
      <THead>
        <tr>
          <Th>Campaign</Th>
          <Th className="w-32">Status</Th>
          <Th className="w-24 text-right">Sent</Th>
          <Th className="w-24 text-right">Delivered</Th>
          <Th className="w-24 text-right">Read</Th>
          <Th className="w-24 text-right">Clicked</Th>
          <Th className="w-28 text-right">Revenue</Th>
        </tr>
      </THead>
      <TBody>
        {items.map((c) => {
          const s = c.stats ?? {};
          return (
            <Tr key={c.id}>
              <Td className="min-w-0">
                <Link href={`/campaigns/${c.id}`} className="run-in block truncate hover:text-spot hover:underline" title={c.name}>
                  {c.name}
                </Link>
                <span className="block truncate text-2xs text-ink-muted">
                  {c.channel?.name ? `${c.channel.name}, ` : ''}
                  {when(c)}
                </span>
              </Td>
              <Td>
                <StatusBadge status={c.status} />
              </Td>
              <Td className="text-right tabular-nums">{formatNumber(s.sent)}</Td>
              <Td className="text-right tabular-nums">
                {formatNumber(s.delivered)}
                <span className="block text-2xs text-ink-muted">{formatPercent(s.deliveryRate)}</span>
              </Td>
              <Td className="text-right tabular-nums">
                {formatNumber(s.read)}
                <span className="block text-2xs text-ink-muted">{formatPercent(s.readRate)}</span>
              </Td>
              <Td className="text-right tabular-nums">
                {formatNumber(s.uniqueClicks)}
                <span className="block text-2xs text-ink-muted">{formatPercent(s.clickRate)}</span>
              </Td>
              <Td className="text-right font-semibold tabular-nums">{formatMoneyMinor(revenueMinor(s))}</Td>
            </Tr>
          );
        })}
      </TBody>
    </Table>
  );
}
