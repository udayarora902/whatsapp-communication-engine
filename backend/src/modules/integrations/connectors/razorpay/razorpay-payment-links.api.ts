import { Injectable } from '@nestjs/common';
import { HttpClientService } from '../../../../infra/http/http-client.service';
import {
  IntegrationCredentialsInvalidError,
  IntegrationRetryableError,
  providerStatusError,
} from '../../integrations.errors';
import { asNumber, asRecord, asString, ConnectorCredentials } from '../connector.interface';

export const RAZORPAY_PAYMENT_LINKS_URL = 'https://api.razorpay.com/v1/payment_links';
// Razorpay refuses links that expire sooner than 15 minutes after creation.
const MIN_EXPIRY_SECONDS = 16 * 60;

export interface PaymentLinkInput {
  amount: number;
  currency: string;
  referenceId: string;
  description?: string;
  customer: { name?: string; contact?: string; email?: string };
  callbackUrl?: string;
  expiresInHours?: number;
  notes?: Record<string, string>;
}

export interface CreatedPaymentLink {
  id: string;
  shortUrl: string;
  status: string;
  amount: number;
  currency: string;
  referenceId: string;
  expireBy: number | null;
  existing: boolean;
}

// Amounts go to Razorpay in the smallest currency unit (paise for INR).
export function paymentLinkRequest(input: PaymentLinkInput, now = Date.now()) {
  const customer = Object.fromEntries(
    Object.entries(input.customer).filter(([, value]) => typeof value === 'string' && value),
  );
  const body: Record<string, unknown> = {
    amount: Math.round(input.amount * 100),
    currency: input.currency,
    accept_partial: false,
    reference_id: input.referenceId.slice(0, 40),
    description: (input.description ?? `Payment for order ${input.referenceId}`).slice(0, 2048),
    customer,
    notify: { sms: false, email: false },
    reminder_enable: false,
    notes: input.notes ?? {},
  };
  if (input.expiresInHours !== undefined) {
    const seconds = Math.max(Math.round(input.expiresInHours * 3600), MIN_EXPIRY_SECONDS);
    body.expire_by = Math.floor(now / 1000) + seconds;
  }
  if (input.callbackUrl) {
    body.callback_url = input.callbackUrl;
    body.callback_method = 'get';
  }
  return body;
}

function toLink(entity: Record<string, unknown>, existing: boolean): CreatedPaymentLink {
  return {
    id: asString(entity.id) ?? '',
    shortUrl: asString(entity.short_url) ?? '',
    status: asString(entity.status) ?? 'created',
    amount: Math.round(asNumber(entity.amount)) / 100,
    currency: asString(entity.currency) ?? 'INR',
    referenceId: asString(entity.reference_id) ?? '',
    expireBy: typeof entity.expire_by === 'number' ? entity.expire_by : null,
    existing,
  };
}

@Injectable()
export class RazorpayPaymentLinksApi {
  constructor(private readonly http: HttpClientService) {}

  // reference_id is unique per Razorpay account. When a retried step finds the link already
  // created for the order, the existing link is returned instead of failing the flow.
  async createPaymentLink(
    credentials: ConnectorCredentials,
    input: PaymentLinkInput,
  ): Promise<CreatedPaymentLink> {
    const body = paymentLinkRequest(input);
    const response = await this.send(
      credentials,
      'create payment link',
      RAZORPAY_PAYMENT_LINKS_URL,
      {
        method: 'POST',
        body,
      },
    );
    if (response.status < 300) {
      return toLink(asRecord(response.body), false);
    }
    const description = asString(asRecord(asRecord(response.body).error).description) ?? '';
    if (response.status === 400 && /reference_id/i.test(description)) {
      const existing = await this.findByReference(credentials, String(body.reference_id));
      if (existing) {
        return existing;
      }
    }
    throw providerStatusError('Razorpay', 'create payment link', response.status, {
      reason: description.slice(0, 200),
    });
  }

  async findByReference(
    credentials: ConnectorCredentials,
    referenceId: string,
  ): Promise<CreatedPaymentLink | null> {
    const url = `${RAZORPAY_PAYMENT_LINKS_URL}?reference_id=${encodeURIComponent(referenceId)}`;
    const response = await this.send(credentials, 'fetch payment link', url, {});
    if (response.status >= 300) {
      throw providerStatusError('Razorpay', 'fetch payment link', response.status);
    }
    const links = asRecord(response.body).payment_links;
    const active = (Array.isArray(links) ? links.map(asRecord) : []).find(
      (link) => asString(link.status) !== 'cancelled' && asString(link.status) !== 'expired',
    );
    return active ? toLink(active, true) : null;
  }

  private async send(
    credentials: ConnectorCredentials,
    action: string,
    url: string,
    options: { method?: 'POST'; body?: unknown },
  ) {
    if (!credentials.keyId || !credentials.keySecret) {
      throw new IntegrationCredentialsInvalidError(
        'Razorpay integration needs keyId and keySecret to create payment links',
      );
    }
    const token = Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString('base64');
    try {
      // Creation is only retried on throttling because a 5xx may still have created the link;
      // the reference_id lookup above recovers that case on the next step attempt.
      return await this.http.requestJson(url, {
        ...options,
        headers: { authorization: `Basic ${token}` },
        retries: 2,
        retryOnStatuses: options.method === 'POST' ? [429] : undefined,
        timeoutMs: 15000,
      });
    } catch (error) {
      throw new IntegrationRetryableError(`Razorpay ${action} failed: ${(error as Error).message}`);
    }
  }
}
