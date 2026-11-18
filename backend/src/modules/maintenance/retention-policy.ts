import { Prisma } from '@prisma/client';

export const RETENTION_BATCH_SIZE = 5000;
export const RETENTION_PAUSE_MS = 50;
export const PROCESSED_WEBHOOK_EVENTS_DAYS = 30;
// Click history backs year over year campaign comparisons, so it outlives most operational data.
export const LINK_CLICKS_DAYS = 400;
// Expired short links stop redirecting; their rows are kept a while for support questions.
export const EXPIRED_TRACKED_LINK_GRACE_DAYS = 90;
export const REFRESH_SESSION_GRACE_DAYS = 30;
export const MESSAGES_DAYS_MIN = 30;
export const MESSAGES_DAYS_MAX = 3650;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface PlatformRetention {
  messagesDays: number;
  auditLogsDays: number;
  webhookDeliveriesDays: number;
  integrationEventsDays: number;
  aiRunsDays: number;
}

export interface OrganizationRetention {
  messagesDays?: number;
}

export function cutoff(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

export function isValidMessagesDays(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MESSAGES_DAYS_MIN &&
    value <= MESSAGES_DAYS_MAX
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// Values outside the allowed bounds are ignored so a bad manual edit can never shorten
// retention below the platform floor.
export function readOrganizationRetention(
  settings: Prisma.JsonValue | null | undefined,
): OrganizationRetention {
  const retention = asRecord(asRecord(settings).retention);
  return isValidMessagesDays(retention.messagesDays)
    ? { messagesDays: retention.messagesDays }
    : {};
}

export interface BatchDeleteOptions {
  batchSize: number;
  pauseMs: number;
  maxBatches?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Runs deleteBatch until it returns fewer rows than the batch size. Small batches with a pause
// keep row locks and WAL bursts short on busy tables.
export async function deleteInBatches(
  deleteBatch: (limit: number) => Promise<number>,
  options: BatchDeleteOptions,
  sleep: (ms: number) => Promise<void> = defaultSleep,
): Promise<number> {
  let total = 0;
  let batches = 0;
  for (;;) {
    const deleted = await deleteBatch(options.batchSize);
    total += deleted;
    batches += 1;
    if (deleted < options.batchSize) {
      break;
    }
    if (options.maxBatches !== undefined && batches >= options.maxBatches) {
      break;
    }
    if (options.pauseMs > 0) {
      await sleep(options.pauseMs);
    }
  }
  return total;
}
