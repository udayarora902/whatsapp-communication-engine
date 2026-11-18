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
  WebhookHeaders,
} from '../connector.interface';
import { verifyHmac } from '../signatures';

const SIGNATURE_HEADER = 'x-razorpay-signature';
const EVENT_ID_HEADER = 'x-razorpay-event-id';

// Razorpay reports amounts in the smallest currency unit (paise for INR).
function minorToMajor(amount: unknown): number {
  return Math.round(asNumber(amount)) / 100;
}

// payment_link.paid confirms a COD to prepaid conversion. The order id travels in the link notes
// (written when the flow created the link) with reference_id as the fallback.
function parsePaymentLinkPaid(
  body: Record<string, unknown>,
  headers: WebhookHeaders,
): NormalizedIntegrationEvent[] {
  const outer = asRecord(body.payload);
  const link = asRecord(asRecord(outer.payment_link).entity);
  const payment = asRecord(asRecord(outer.payment).entity);
  const notes = asRecord(link.notes);
  const customer = asRecord(link.customer);
  const linkId = asString(link.id) ?? '';
  const orderId = asString(notes.orderId) ?? asString(link.reference_id) ?? linkId;
  const amount = minorToMajor(link.amount_paid ?? link.amount);
  const currency = asString(link.currency) ?? 'INR';
  return [
    {
      externalEventId: headerValue(headers, EVENT_ID_HEADER) ?? `payment_link.paid:${linkId}`,
      eventType: 'payment_link.paid',
      occurredAt: asDate(payment.created_at ?? body.created_at),
      contact: {
        phone: asString(customer.contact) ?? asString(payment.contact),
        email: asString(customer.email) ?? asString(payment.email),
        firstName: asString(customer.name),
      },
      payment: { id: asString(payment.id) ?? linkId, amount, currency },
      order: { id: orderId, amount, currency },
      raw: {
        event: 'payment_link.paid',
        paymentLinkId: linkId,
        referenceId: asString(link.reference_id),
        shopifyIntegrationId: asString(notes.shopifyIntegrationId),
      },
    },
  ];
}

export function parseRazorpayWebhook(
  payload: unknown,
  headers: WebhookHeaders,
): NormalizedIntegrationEvent[] {
  const body = asRecord(payload);
  const event = asString(body.event) ?? '';
  if (event === 'payment_link.paid') {
    return parsePaymentLinkPaid(body, headers);
  }
  const payment = asRecord(asRecord(asRecord(body.payload).payment).entity);
  const externalEventId =
    headerValue(headers, EVENT_ID_HEADER) ??
    `${event}:${asString(payment.id) ?? ''}:${asString(body.created_at) ?? ''}`;
  if (event !== 'payment.failed' && event !== 'payment.captured') {
    return [];
  }
  const notes = asRecord(payment.notes);
  return [
    {
      externalEventId,
      eventType: event,
      occurredAt: asDate(payment.created_at ?? body.created_at),
      contact: {
        phone: asString(payment.contact),
        email: asString(payment.email),
        firstName: asString(notes.name) ?? asString(notes.first_name),
        externalId: asString(payment.customer_id),
      },
      payment: {
        id: asString(payment.id) ?? externalEventId,
        amount: minorToMajor(payment.amount),
        currency: asString(payment.currency) ?? 'INR',
        reason: asString(payment.error_description) ?? asString(payment.error_reason),
      },
      raw: { event, orderId: asString(payment.order_id), method: asString(payment.method) },
    },
  ];
}

@Injectable()
export class RazorpayConnector implements IntegrationConnector {
  readonly provider = IntegrationProvider.RAZORPAY;
  readonly authType: ConnectorAuthType = 'webhook_secret';
  readonly supportedAuthTypes: ConnectorAuthType[] = ['webhook_secret', 'api_key'];
  readonly supportsWebhooks = true;
  readonly webhookSecretField = 'webhookSecret';

  constructor(private readonly http: HttpClientService) {}

  async validateCredentials(
    credentials: ConnectorCredentials,
  ): Promise<CredentialValidationResult> {
    if (!credentials.webhookSecret || credentials.webhookSecret.length < 8) {
      return { ok: false, error: 'webhookSecret of at least 8 characters is required' };
    }
    // Key id and secret are optional. When present we confirm them against the payments API.
    if (!credentials.keyId || !credentials.keySecret) {
      return { ok: true, details: { mode: 'webhook_only' } };
    }
    try {
      const response = await this.http.requestJson('https://api.razorpay.com/v1/payments?count=1', {
        headers: this.authHeaders(credentials),
        retries: 1,
      });
      if (response.status !== 200) {
        return { ok: false, error: `Razorpay responded with status ${response.status}` };
      }
      return { ok: true, externalAccountId: credentials.keyId, details: { mode: 'api' } };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  verifyWebhook(rawBody: Buffer, headers: WebhookHeaders, secret: string): boolean {
    return verifyHmac(secret, rawBody, headerValue(headers, SIGNATURE_HEADER), 'hex');
  }

  parseWebhook(
    payload: unknown,
    headers: WebhookHeaders,
    _config: ConnectorConfig,
  ): NormalizedIntegrationEvent[] {
    return parseRazorpayWebhook(payload, headers);
  }

  async healthCheck(credentials: ConnectorCredentials): Promise<HealthCheckResult> {
    const result = await this.validateCredentials(credentials);
    return { healthy: result.ok, details: result.details, error: result.error };
  }

  private authHeaders(credentials: ConnectorCredentials): Record<string, string> {
    const token = Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString('base64');
    return { authorization: `Basic ${token}` };
  }
}
