import { Injectable } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import {
  asDate,
  asRecord,
  asString,
  ConnectorAuthType,
  ConnectorConfig,
  ConnectorCredentials,
  CredentialValidationResult,
  HealthCheckResult,
  headerValue,
  IntegrationConnector,
  NormalizedEventType,
  NormalizedIntegrationEvent,
  NormalizedOrderItem,
  WebhookHeaders,
} from '../connector.interface';
import { resolveNumber, resolvePath, resolveString } from '../json-path';
import { safeEqual, verifyHmac } from '../signatures';

const TOKEN_HEADER = 'x-webhook-token';
const EVENT_TYPES = new Set<NormalizedEventType>([
  'order.created',
  'order.delivered',
  'payment.failed',
  'payment.captured',
  'cart.abandoned',
  'customer.created',
  'custom',
]);

export interface GenericWebhookMapping {
  eventType?: { path?: string; value?: string; map?: Record<string, string> };
  externalEventId?: string;
  occurredAt?: string;
  contact?: {
    phone?: string;
    email?: string;
    firstName?: string;
    lastName?: string;
    externalId?: string;
  };
  order?: {
    id?: string;
    number?: string;
    amount?: string;
    currency?: string;
    status?: string;
    items?: { path: string; name?: string; quantity?: string; price?: string };
  };
  payment?: { id?: string; amount?: string; currency?: string; reason?: string };
}

export function resolveEventType(
  payload: unknown,
  mapping: GenericWebhookMapping,
): NormalizedEventType {
  const spec = mapping.eventType ?? {};
  if (spec.value && EVENT_TYPES.has(spec.value as NormalizedEventType)) {
    return spec.value as NormalizedEventType;
  }
  const rawValue = resolveString(payload, spec.path);
  const mapped = rawValue && spec.map ? spec.map[rawValue] : rawValue;
  return mapped && EVENT_TYPES.has(mapped as NormalizedEventType)
    ? (mapped as NormalizedEventType)
    : 'custom';
}

function mapItems(
  payload: unknown,
  spec: NonNullable<GenericWebhookMapping['order']>['items'],
): NormalizedOrderItem[] | undefined {
  if (!spec) {
    return undefined;
  }
  const list = resolvePath(payload, spec.path);
  if (!Array.isArray(list)) {
    return undefined;
  }
  return list.map((item) => ({
    name: resolveString(item, spec.name ?? 'name') ?? 'Item',
    quantity: resolveNumber(item, spec.quantity ?? 'quantity') ?? 1,
    price: resolveNumber(item, spec.price ?? 'price') ?? 0,
  }));
}

export function applyMapping(
  payload: unknown,
  mapping: GenericWebhookMapping,
  fallbackId: string,
): NormalizedIntegrationEvent {
  const contactSpec = mapping.contact ?? {};
  const event: NormalizedIntegrationEvent = {
    externalEventId: resolveString(payload, mapping.externalEventId) ?? fallbackId,
    eventType: resolveEventType(payload, mapping),
    occurredAt: asDate(resolvePath(payload, mapping.occurredAt)),
    contact: {
      phone: resolveString(payload, contactSpec.phone),
      email: resolveString(payload, contactSpec.email),
      firstName: resolveString(payload, contactSpec.firstName),
      lastName: resolveString(payload, contactSpec.lastName),
      externalId: resolveString(payload, contactSpec.externalId),
    },
    raw: asRecord(payload),
  };
  if (mapping.order) {
    const amount = resolveNumber(payload, mapping.order.amount);
    event.order = {
      id: resolveString(payload, mapping.order.id) ?? event.externalEventId,
      number: resolveString(payload, mapping.order.number),
      amount: amount ?? 0,
      currency: resolveString(payload, mapping.order.currency) ?? 'INR',
      status: resolveString(payload, mapping.order.status),
      items: mapItems(payload, mapping.order.items),
    };
  }
  if (mapping.payment) {
    event.payment = {
      id: resolveString(payload, mapping.payment.id) ?? event.externalEventId,
      amount: resolveNumber(payload, mapping.payment.amount) ?? 0,
      currency: resolveString(payload, mapping.payment.currency) ?? 'INR',
      reason: resolveString(payload, mapping.payment.reason),
    };
  }
  return event;
}

@Injectable()
export class GenericWebhookConnector implements IntegrationConnector {
  readonly provider = IntegrationProvider.GENERIC_WEBHOOK;
  readonly authType: ConnectorAuthType = 'webhook_secret';
  readonly supportedAuthTypes: ConnectorAuthType[] = ['webhook_secret'];
  readonly supportsWebhooks = true;
  readonly webhookSecretField = 'token';

  async validateCredentials(
    credentials: ConnectorCredentials,
  ): Promise<CredentialValidationResult> {
    if (!credentials.token || credentials.token.length < 16) {
      return { ok: false, error: 'token must be at least 16 characters' };
    }
    return { ok: true };
  }

  // Without a signatureHeader the sender presents the shared token in X-Webhook-Token. With one,
  // the header must carry a hex or base64 HMAC SHA256 of the raw body keyed with the token.
  verifyWebhook(
    rawBody: Buffer,
    headers: WebhookHeaders,
    secret: string,
    config: ConnectorConfig,
  ): boolean {
    const signatureHeader = asString(config.signatureHeader);
    if (signatureHeader) {
      const provided = headerValue(headers, signatureHeader);
      const encoding = asString(config.signatureEncoding) === 'base64' ? 'base64' : 'hex';
      return verifyHmac(secret, rawBody, provided, encoding);
    }
    return safeEqual(secret, headerValue(headers, TOKEN_HEADER));
  }

  parseWebhook(
    payload: unknown,
    headers: WebhookHeaders,
    config: ConnectorConfig,
  ): NormalizedIntegrationEvent[] {
    const mapping = asRecord(config.mapping) as GenericWebhookMapping;
    const fallbackId =
      headerValue(headers, 'x-webhook-id') ??
      headerValue(headers, 'idempotency-key') ??
      `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    return [applyMapping(payload, mapping, fallbackId)];
  }

  async healthCheck(): Promise<HealthCheckResult> {
    return { healthy: true, details: { mode: 'inbound_only' } };
  }
}
