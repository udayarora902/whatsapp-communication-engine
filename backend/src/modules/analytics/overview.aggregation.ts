import { AgentRow, TimeseriesBucket, TimeseriesInterval } from './analytics.types';
import { stepInterval, truncateToInterval } from './analytics-range';

export function ratio(numerator: number, denominator: number): number {
  if (denominator <= 0) {
    return 0;
  }
  return Math.round((numerator / denominator) * 10000) / 10000;
}

export function countsByKey<K extends string>(
  rows: Array<{ key: K; count: number }>,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    out[row.key] = (out[row.key] ?? 0) + row.count;
  }
  return out;
}

export function sumCounts(byKey: Record<string, number>, keys: string[]): number {
  return keys.reduce((acc, key) => acc + (byKey[key] ?? 0), 0);
}

// A READ message was delivered first, so delivered includes READ. FAILED is terminal.
export function messageRates(outbound: number, byStatus: Record<string, number>) {
  const delivered = sumCounts(byStatus, ['DELIVERED', 'READ']);
  const read = byStatus.READ ?? 0;
  const failed = byStatus.FAILED ?? 0;
  return {
    deliveryRate: ratio(delivered, outbound),
    readRate: ratio(read, outbound),
    failedRate: ratio(failed, outbound),
  };
}

export interface AssignedRow {
  userId: string;
  assigned: number;
}

export interface ResolvedRow {
  userId: string;
  resolved: number;
  avgFirstResponseSeconds: number | null;
}

export function mergeAgentRows(
  assigned: AssignedRow[],
  resolved: ResolvedRow[],
  names: Map<string, string>,
): AgentRow[] {
  const byUser = new Map<string, AgentRow>();
  const ensure = (userId: string): AgentRow => {
    let row = byUser.get(userId);
    if (!row) {
      row = {
        userId,
        name: names.get(userId) ?? 'Unknown user',
        assigned: 0,
        resolved: 0,
        avgFirstResponseSeconds: null,
      };
      byUser.set(userId, row);
    }
    return row;
  };
  for (const a of assigned) {
    ensure(a.userId).assigned += a.assigned;
  }
  for (const r of resolved) {
    const row = ensure(r.userId);
    row.resolved += r.resolved;
    row.avgFirstResponseSeconds =
      r.avgFirstResponseSeconds === null ? null : Math.round(r.avgFirstResponseSeconds);
  }
  return Array.from(byUser.values()).sort(
    (a, b) => b.resolved - a.resolved || b.assigned - a.assigned,
  );
}

export function revenueByCurrency(
  rows: Array<{ currency: string; orders: number; amount: number }>,
) {
  const amountByCurrency: Record<string, number> = {};
  let orders = 0;
  for (const row of rows) {
    const currency = (row.currency || 'INR').toUpperCase();
    amountByCurrency[currency] =
      Math.round(((amountByCurrency[currency] ?? 0) + row.amount) * 100) / 100;
    orders += row.orders;
  }
  return { ordersFromIntegrations: orders, amountByCurrency };
}

export interface RawBucketRow {
  bucket: Date | string;
  direction: string;
  count: number;
}

// Fills every interval between from and to so charts never show gaps for silent periods.
export function fillBuckets(
  rows: RawBucketRow[],
  from: Date,
  to: Date,
  interval: TimeseriesInterval,
): TimeseriesBucket[] {
  const map = new Map<string, TimeseriesBucket>();
  for (
    let cursor = truncateToInterval(from, interval);
    cursor < to;
    cursor = stepInterval(cursor, interval)
  ) {
    const key = cursor.toISOString();
    map.set(key, { bucket: key, inbound: 0, outbound: 0 });
  }
  for (const row of rows) {
    const key = new Date(row.bucket).toISOString();
    const entry = map.get(key) ?? { bucket: key, inbound: 0, outbound: 0 };
    if (row.direction === 'INBOUND') {
      entry.inbound += Number(row.count);
    } else {
      entry.outbound += Number(row.count);
    }
    map.set(key, entry);
  }
  return Array.from(map.values()).sort((a, b) => a.bucket.localeCompare(b.bucket));
}

export function toNumber(value: unknown): number {
  if (typeof value === 'bigint') {
    return Number(value);
  }
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}
