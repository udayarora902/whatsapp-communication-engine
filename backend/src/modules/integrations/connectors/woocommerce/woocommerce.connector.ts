import { Injectable } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import { HttpClientService } from '../../../../infra/http/http-client.service';
import {
  asDate,
  asNumber,
  asRecord,
  asString,
  ConnectorAuthType,
  ConnectorConfig,
  ConnectorCredentials,
  CredentialValidationResult,
  HealthCheckResult,
  headerValue,
  IntegrationConnector,
  NormalizedIntegrationEvent,
  NormalizedOrderItem,
  WebhookHeaders,
} from '../connector.interface';
import { verifyHmac } from '../signatures';

const SIGNATURE_HEADER = 'x-wc-webhook-signature';
const TOPIC_HEADER = 'x-wc-webhook-topic';
const DELIVERY_HEADER = 'x-wc-webhook-delivery-id';

function items(value: unknown): NormalizedOrderItem[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((entry) => {
    const record = asRecord(entry);
    return {
      name: asString(record.name) ?? 'Item',
      quantity: asNumber(record.quantity) || 1,
      price: asNumber(record.price) || asNumber(record.total),
    };
  });
}

export function parseWooCommerceWebhook(
  payload: unknown,
  headers: WebhookHeaders,
): NormalizedIntegrationEvent[] {
  const body = asRecord(payload);
  const topic = headerValue(headers, TOPIC_HEADER) ?? '';
  const externalEventId =
    headerValue(headers, DELIVERY_HEADER) ??
    `${topic}:${asString(body.id) ?? ''}:${asString(body.date_modified) ?? ''}`;
  const billing = asRecord(body.billing);
  const shipping = asRecord(body.shipping);
  const contact = {
    phone: asString(billing.phone) ?? asString(shipping.phone),
    email: asString(billing.email),
    firstName: asString(billing.first_name),
    lastName: asString(billing.last_name),
    externalId: asString(body.customer_id) === '0' ? undefined : asString(body.customer_id),
  };
  const status = asString(body.status);
  let eventType: NormalizedIntegrationEvent['eventType'] | undefined;
  if (topic === 'order.created') {
    eventType = 'order.created';
  } else if (topic === 'order.completed' || (topic === 'order.updated' && status === 'completed')) {
    eventType = 'order.delivered';
  } else if (topic === 'customer.created') {
    return [
      {
        externalEventId,
        eventType: 'customer.created',
        occurredAt: asDate(body.date_created),
        contact: {
          phone: asString(billing.phone),
          email: asString(body.email) ?? asString(billing.email),
          firstName: asString(body.first_name),
          lastName: asString(body.last_name),
          externalId: asString(body.id),
        },
        raw: { topic, ...body },
      },
    ];
  }
  if (!eventType) {
    return [];
  }
  return [
    {
      externalEventId,
      eventType,
      occurredAt: asDate(body.date_modified ?? body.date_created),
      contact,
      order: {
        id: asString(body.id) ?? externalEventId,
        number: asString(body.number),
        amount: asNumber(body.total),
        currency: asString(body.currency) ?? 'USD',
        items: items(body.line_items),
        status,
      },
      raw: { topic, ...body },
    },
  ];
}

@Injectable()
export class WooCommerceConnector implements IntegrationConnector {
  readonly provider = IntegrationProvider.WOOCOMMERCE;
  readonly authType: ConnectorAuthType = 'api_key';
  readonly supportedAuthTypes: ConnectorAuthType[] = ['api_key'];
  readonly supportsWebhooks = true;
  readonly webhookSecretField = 'webhookSecret';

  constructor(private readonly http: HttpClientService) {}

  async validateCredentials(
    credentials: ConnectorCredentials,
  ): Promise<CredentialValidationResult> {
    if (!credentials.storeUrl || !credentials.consumerKey || !credentials.consumerSecret) {
      return { ok: false, error: 'storeUrl, consumerKey and consumerSecret are required' };
    }
    try {
      const base = new URL(credentials.storeUrl);
      const response = await this.http.requestJson<{ environment?: { version?: string } }>(
        `${base.origin}/wp-json/wc/v3/system_status`,
        { headers: this.authHeaders(credentials), retries: 1, enforcePublicTarget: true },
      );
      if (response.status !== 200) {
        return { ok: false, error: `WooCommerce responded with status ${response.status}` };
      }
      return {
        ok: true,
        externalAccountId: base.host,
        details: { wooVersion: response.body?.environment?.version },
      };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  verifyWebhook(rawBody: Buffer, headers: WebhookHeaders, secret: string): boolean {
    return verifyHmac(secret, rawBody, headerValue(headers, SIGNATURE_HEADER), 'base64');
  }

  parseWebhook(
    payload: unknown,
    headers: WebhookHeaders,
    _config: ConnectorConfig,
  ): NormalizedIntegrationEvent[] {
    return parseWooCommerceWebhook(payload, headers);
  }

  async healthCheck(credentials: ConnectorCredentials): Promise<HealthCheckResult> {
    const result = await this.validateCredentials(credentials);
    return { healthy: result.ok, details: result.details, error: result.error };
  }

  private authHeaders(credentials: ConnectorCredentials): Record<string, string> {
    const token = Buffer.from(`${credentials.consumerKey}:${credentials.consumerSecret}`).toString(
      'base64',
    );
    return { authorization: `Basic ${token}` };
  }
}
