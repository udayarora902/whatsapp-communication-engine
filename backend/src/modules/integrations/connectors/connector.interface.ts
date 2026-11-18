import { IntegrationProvider } from '@prisma/client';

export type ConnectorAuthType = 'oauth' | 'api_key' | 'webhook_secret' | 'smtp';

export type NormalizedEventType =
  | 'order.created'
  | 'order.delivered'
  | 'order.cancelled'
  | 'order.shipped'
  | 'order.out_for_delivery'
  | 'refund.created'
  | 'payment_link.paid'
  | 'payment.failed'
  | 'payment.captured'
  | 'cart.abandoned'
  | 'customer.created'
  | 'custom';

export interface NormalizedContact {
  phone?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  externalId?: string;
}

export interface NormalizedOrderItem {
  name: string;
  quantity: number;
  price: number;
  sku?: string;
  variantId?: string;
  productId?: string;
}

// Commerce details richer providers (Shopify) fill in. Every field is optional so simple
// connectors keep producing the basic order shape.
export interface NormalizedOrderDetails {
  name?: string;
  paymentGateway?: string;
  isCod?: boolean;
  financialStatus?: string;
  shippingCity?: string;
  shippingPincode?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  carrier?: string;
  discountCodes?: string[];
  customerLocale?: string;
  checkoutToken?: string;
  cancelReason?: string;
  refundId?: string;
  refundAmount?: number;
  fulfillmentId?: string;
  shipmentStatus?: string;
}

export interface NormalizedOrder extends NormalizedOrderDetails {
  id: string;
  number?: string;
  amount: number;
  currency: string;
  items?: NormalizedOrderItem[];
  status?: string;
}

export interface NormalizedPayment {
  id: string;
  amount: number;
  currency: string;
  reason?: string;
}

export interface NormalizedIntegrationEvent {
  externalEventId: string;
  eventType: NormalizedEventType;
  occurredAt: Date;
  contact: NormalizedContact;
  order?: NormalizedOrder;
  payment?: NormalizedPayment;
  raw: Record<string, unknown>;
}

// Header names are lower cased by the HTTP layer so connectors can look them up directly.
export type WebhookHeaders = Record<string, string | string[] | undefined>;

export type ConnectorCredentials = Record<string, string>;
export type ConnectorConfig = Record<string, unknown>;

export interface CredentialValidationResult {
  ok: boolean;
  externalAccountId?: string;
  details?: Record<string, unknown>;
  error?: string;
}

export interface HealthCheckResult {
  healthy: boolean;
  details?: Record<string, unknown>;
  error?: string;
}

export interface OAuthCallbackInput {
  code: string;
  state: string;
  query: Record<string, string>;
}

export interface OAuthResult {
  credentials: ConnectorCredentials;
  externalAccountId: string;
  webhookSecret?: string;
  config?: ConnectorConfig;
}

export interface IntegrationConnector {
  readonly provider: IntegrationProvider;
  readonly authType: ConnectorAuthType;
  readonly supportedAuthTypes: ConnectorAuthType[];
  readonly supportsWebhooks: boolean;
  // Name of the credential field that holds the inbound webhook secret. It is stored separately
  // from the other credentials so webhook verification never has to decrypt the full bundle.
  readonly webhookSecretField?: string;
  getInstallUrl?(state: string, params: Record<string, string>): string;
  completeOAuth?(input: OAuthCallbackInput): Promise<OAuthResult>;
  setupWebhooks?(credentials: ConnectorCredentials, webhookUrl: string): Promise<void>;
  validateCredentials(
    credentials: ConnectorCredentials,
    config: ConnectorConfig,
  ): Promise<CredentialValidationResult>;
  verifyWebhook(
    rawBody: Buffer,
    headers: WebhookHeaders,
    secret: string,
    config: ConnectorConfig,
  ): boolean;
  parseWebhook(
    payload: unknown,
    headers: WebhookHeaders,
    config: ConnectorConfig,
  ): NormalizedIntegrationEvent[];
  healthCheck(
    credentials: ConnectorCredentials,
    config: ConnectorConfig,
  ): Promise<HealthCheckResult>;
  disconnect?(credentials: ConnectorCredentials, config: ConnectorConfig): Promise<void>;
}

export function headerValue(headers: WebhookHeaders, name: string): string | undefined {
  const value = headers[name.toLowerCase()];
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value.length > 0 ? value : undefined;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

export function asNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function asDate(value: unknown, fallback = new Date()): Date {
  if (typeof value === 'string' || typeof value === 'number') {
    const seconds = typeof value === 'number' && value < 1e12 ? value * 1000 : value;
    const date = new Date(seconds);
    if (!Number.isNaN(date.getTime())) {
      return date;
    }
  }
  return fallback;
}
