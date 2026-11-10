import { ProviderKind } from '@prisma/client';
import { createHash } from 'node:crypto';

export interface WebhookInboundJobData {
  provider: ProviderKind;
  body: unknown;
  // Set for mock and Evolution webhooks, which are routed by the authenticated channel id in the url.
  channelId?: string;
  receivedAt: string;
}

// Meta retries deliveries that were not acknowledged quickly enough. A body hash as job id makes
// BullMQ drop the duplicate before it is processed.
export function buildWebhookJobId(provider: ProviderKind, rawBody: Buffer | string): string {
  const digest = createHash('sha256').update(rawBody).digest('hex').slice(0, 40);
  return `webhook:${provider.toLowerCase()}:${digest}`;
}
