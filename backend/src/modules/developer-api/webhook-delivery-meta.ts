import { Prisma, WebhookDelivery } from '@prisma/client';

// Delivery metadata has no column of its own, so it rides in the payload JSON under a reserved
// key. It is stripped before signing and sending, and before the row is shown to API clients.
export const DELIVERY_META_KEY = '_delivery';

export interface DeliveryMeta {
  durationMs: number;
  attemptedAt: string;
}

export function splitPayload(payload: Prisma.JsonValue): {
  envelope: Record<string, unknown>;
  meta: DeliveryMeta | null;
} {
  const record =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {};
  const { [DELIVERY_META_KEY]: rawMeta, ...envelope } = record;
  const meta =
    rawMeta &&
    typeof rawMeta === 'object' &&
    typeof (rawMeta as DeliveryMeta).durationMs === 'number'
      ? (rawMeta as DeliveryMeta)
      : null;
  return { envelope, meta };
}

export function withMeta(
  envelope: Record<string, unknown>,
  meta: DeliveryMeta,
): Prisma.InputJsonObject {
  return { ...envelope, [DELIVERY_META_KEY]: meta } as unknown as Prisma.InputJsonObject;
}

export type PresentedDelivery = WebhookDelivery & { durationMs: number | null };

export function presentDelivery(row: WebhookDelivery): PresentedDelivery {
  const { envelope, meta } = splitPayload(row.payload);
  return { ...row, payload: envelope as Prisma.JsonObject, durationMs: meta?.durationMs ?? null };
}
