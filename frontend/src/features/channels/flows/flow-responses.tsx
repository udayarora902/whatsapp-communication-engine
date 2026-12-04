'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { downloadFile } from '@/features/analytics/download';
import { apiFetch } from '@/lib/api/client';
import { formatDateTime } from '@/lib/utils';
import { Section, toastError, type Paginated } from '../shared';

interface FlowResponseRow {
  id: string;
  contactId: string;
  conversationId: string;
  response: Record<string, unknown>;
  receivedAt: string;
}

function show(value: unknown): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export function FlowResponses({ flowId, flowName }: { flowId: string; flowName: string }) {
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const list = useQuery({
    queryKey: ['flows', flowId, 'responses', page],
    queryFn: () => apiFetch<Paginated<FlowResponseRow>>(`/whatsapp-flows/${flowId}/responses?page=${page}&pageSize=25`),
    placeholderData: keepPreviousData,
  });
  const fields = Array.from(new Set((list.data?.items ?? []).flatMap((r) => Object.keys(r.response ?? {}).filter((k) => k !== 'flow_token')))).sort().slice(0, 6);
  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadFile(`/whatsapp-flows/${flowId}/responses/export`, `${flowName}-responses.csv`);
    } catch (e) {
      toastError(e);
    } finally {
      setExporting(false);
    }
  };
  return (
    <Section title="Responses" actions={<Button size="sm" onClick={exportCsv} loading={exporting} disabled={!list.data?.total}>Export CSV</Button>}>
      {list.isPending ? <SkeletonRows rows={3} /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.data.items.length === 0 ? (
        <EmptyState title="No responses yet" body="Send this flow from a template button or an automation; each completed form appears here." />
      ) : (
        <div>
          <Table>
            <THead><tr><Th>Received</Th>{fields.map((f) => <Th key={f}>{f.replace(/_/g, ' ')}</Th>)}</tr></THead>
            <TBody>
              {list.data.items.map((r) => (
                <Tr key={r.id}>
                  <Td className="whitespace-nowrap tabular-nums text-ink-soft">{formatDateTime(r.receivedAt)}</Td>
                  {fields.map((f) => <Td key={f} className="max-w-56 truncate">{show(r.response?.[f])}</Td>)}
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
        </div>
      )}
    </Section>
  );
}
