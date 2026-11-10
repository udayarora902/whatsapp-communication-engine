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
import { hmacSha256, safeEqual } from '../signatures';

const SIGNATURE_HEADER = 'stripe-signature';
export const STRIPE_TOLERANCE_SECONDS = 300;
const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

function minorToMajor(amount: unknown, currency: string): number {
  const value = Math.round(asNumber(amount));
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? value : value / 100;
}

// Header format: t=<unix seconds>,v1=<hex>,v1=<hex>. Several v1 entries appear during secret
// rotation, so any matching signature within the tolerance window is accepted.
export function verifyStripeSignature(
  rawBody: Buffer,
  header: string | undefined,
  secret: string,
  nowSeconds: number,
  toleranceSeconds = STRIPE_TOLERANCE_SECONDS,
): boolean {
  if (!header || !secret) {
    return false;
  }
  let timestamp: string | undefined;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [key, value] = part.trim().split('=', 2);
    if (key === 't') {
      timestamp = value;
    } else if (key === 'v1' && value) {
      signatures.push(value);
    }
  }
  if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) {
    return false;
  }
  if (Math.abs(nowSeconds - Number(timestamp)) > toleranceSeconds) {
    return false;
  }
  const expected = hmacSha256(
    secret,
    Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]),
    'hex',
  );
  let matched = false;
  for (const signature of signatures) {
    // Every candidate is compared so the loop does not reveal which one matched.
    if (safeEqual(expected, signature)) {
      matched = true;
    }
  }
  return matched;
}

function contactFrom(object: Record<string, unknown>) {
  const details = asRecord(object.billing_details);
  const customer = asRecord(object.customer_details);
  return {
    phone: asString(details.phone) ?? asString(customer.phone) ?? asString(object.customer_phone),
    email:
      asString(details.email) ??
      asString(customer.email) ??
      asString(object.customer_email) ??
      asString(object.receipt_email),
    firstName: asString(details.name) ?? asString(object.customer_name),
    externalId: asString(object.customer),
  };
}

export function parseStripeWebhook(payload: unknown): NormalizedIntegrationEvent[] {
  const body = asRecord(payload);
  const type = asString(body.type) ?? '';
  const object = asRecord(asRecord(body.data).object);
  const externalEventId = asString(body.id) ?? `${type}:${asString(object.id) ?? ''}`;
  let eventType: NormalizedIntegrationEvent['eventType'] | undefined;
  if (type === 'invoice.payment_failed' || type === 'payment_intent.payment_failed') {
    eventType = 'payment.failed';
  } else if (type === 'charge.succeeded') {
    eventType = 'payment.captured';
  }
  if (!eventType) {
    return [];
  }
  const currency = asString(object.currency) ?? 'usd';
  const lastError = asRecord(object.last_payment_error);
  const amount = object.amount ?? object.amount_due ?? object.amount_captured;
  return [
    {
      externalEventId,
      eventType,
      occurredAt: asDate(body.created ?? object.created),
      contact: contactFrom(object),
      payment: {
        id: asString(object.id) ?? externalEventId,
        amount: minorToMajor(amount, currency),
        currency: currency.toUpperCase(),
        reason:
          asString(lastError.message) ??
          asString(object.failure_message) ??
          asString(asRecord(object.outcome).seller_message),
      },
      raw: { type, object: asString(object.object), livemode: body.livemode === true },
    },
  ];
}

@Injectable()
export class StripeConnector implements IntegrationConnector {
  readonly provider = IntegrationProvider.STRIPE;
  readonly authType: ConnectorAuthType = 'webhook_secret';
  readonly supportedAuthTypes: ConnectorAuthType[] = ['webhook_secret', 'api_key'];
  readonly supportsWebhooks = true;
  readonly webhookSecretField = 'webhookSecret';

  constructor(private readonly http: HttpClientService) {}

  async validateCredentials(
    credentials: ConnectorCredentials,
  ): Promise<CredentialValidationResult> {
    if (!credentials.webhookSecret || !credentials.webhookSecret.startsWith('whsec_')) {
      return { ok: false, error: 'webhookSecret must be a Stripe signing secret (whsec_...)' };
    }
    if (!credentials.apiKey) {
      return { ok: true, details: { mode: 'webhook_only' } };
    }
    try {
      const response = await this.http.requestJson<{
        id?: string;
        settings?: { dashboard?: { display_name?: string } };
      }>('https://api.stripe.com/v1/account', {
        headers: { authorization: `Bearer ${credentials.apiKey}` },
        retries: 1,
      });
      if (response.status !== 200) {
        return { ok: false, error: `Stripe responded with status ${response.status}` };
      }
      return {
        ok: true,
        externalAccountId: response.body?.id,
        details: { mode: 'api', accountName: response.body?.settings?.dashboard?.display_name },
      };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  verifyWebhook(rawBody: Buffer, headers: WebhookHeaders, secret: string): boolean {
    return verifyStripeSignature(
      rawBody,
      headerValue(headers, SIGNATURE_HEADER),
      secret,
      Math.floor(Date.now() / 1000),
    );
  }

  parseWebhook(
    payload: unknown,
    _headers: WebhookHeaders,
    _config: ConnectorConfig,
  ): NormalizedIntegrationEvent[] {
    return parseStripeWebhook(payload);
  }

  async healthCheck(credentials: ConnectorCredentials): Promise<HealthCheckResult> {
    const result = await this.validateCredentials(credentials);
    return { healthy: result.ok, details: result.details, error: result.error };
  }
}
