// Display and form metadata for the connectors the API registers (GET /integrations/providers).
// Credential field names match what each backend connector validates.

export type ProviderId = 'SHOPIFY' | 'WOOCOMMERCE' | 'RAZORPAY' | 'STRIPE' | 'GENERIC_REST' | 'GENERIC_WEBHOOK' | 'SMTP' | 'GOOGLE_SHEETS';

export interface CredentialField {
  key: string;
  label: string;
  type?: 'text' | 'password' | 'url' | 'number' | 'email';
  required?: boolean;
  hint?: string;
  pattern?: RegExp;
  message?: string;
  target?: 'credentials' | 'config';
  placeholder?: string;
}

export interface ProviderMeta {
  label: string;
  purpose: string;
  // oauth providers connect through a redirect; the others through a credentials form.
  oauth?: { slug: string; needsShop?: boolean };
  fields?: CredentialField[];
  authType?: (values: Record<string, string>) => string;
  mapping?: boolean;
}

export const PROVIDERS: Record<ProviderId, ProviderMeta> = {
  SHOPIFY: { label: 'Shopify', purpose: 'Orders, abandoned carts, COD confirmation and product import.', oauth: { slug: 'shopify', needsShop: true } },
  WOOCOMMERCE: {
    label: 'WooCommerce',
    purpose: 'Order events and customer sync from a WordPress store.',
    authType: () => 'api_key',
    fields: [
      { key: 'storeUrl', label: 'Store URL', type: 'url', required: true, pattern: /^https:\/\/\S+$/, message: 'Use the https address of the store', placeholder: 'https://store.example.com' },
      { key: 'consumerKey', label: 'Consumer key', required: true, placeholder: 'ck_...' },
      { key: 'consumerSecret', label: 'Consumer secret', type: 'password', required: true },
      { key: 'webhookSecret', label: 'Webhook secret', type: 'password', hint: 'The secret you set on the WooCommerce webhook, used to verify deliveries.' },
    ],
  },
  RAZORPAY: {
    label: 'Razorpay',
    purpose: 'Payment captured and failed events for COD to prepaid and payment reminders.',
    authType: (v) => (v.keyId ? 'api_key' : 'webhook_secret'),
    fields: [
      { key: 'webhookSecret', label: 'Webhook secret', type: 'password', required: true, pattern: /^.{8,}$/, message: 'At least 8 characters' },
      { key: 'keyId', label: 'Key id (optional)', hint: 'Add API keys to create payment links.', placeholder: 'rzp_live_...' },
      { key: 'keySecret', label: 'Key secret (optional)', type: 'password' },
    ],
  },
  STRIPE: {
    label: 'Stripe',
    purpose: 'Checkout and payment events for international stores.',
    authType: (v) => (v.apiKey ? 'api_key' : 'webhook_secret'),
    fields: [
      { key: 'webhookSecret', label: 'Webhook signing secret', type: 'password', required: true, pattern: /^whsec_\S+$/, message: 'Stripe signing secrets start with whsec_' },
      { key: 'apiKey', label: 'Secret key (optional)', type: 'password', placeholder: 'sk_live_...' },
    ],
  },
  GENERIC_WEBHOOK: {
    label: 'Generic webhook',
    purpose: 'Any system that can POST JSON: map its fields to orders, payments and contacts.',
    authType: () => 'webhook_secret',
    mapping: true,
    fields: [
      { key: 'token', label: 'Shared secret', type: 'password', required: true, pattern: /^.{16,}$/, message: 'At least 16 characters', hint: 'Senders present it in X-Webhook-Token, or sign the body with it when a signature header is set.' },
      { key: 'signatureHeader', label: 'Signature header (optional)', target: 'config', placeholder: 'X-Signature' },
    ],
  },
  GENERIC_REST: {
    label: 'Generic REST API',
    purpose: 'Call your own API from automations with a stored auth header.',
    authType: () => 'api_key',
    fields: [
      { key: 'baseUrl', label: 'Base URL', type: 'url', required: true, pattern: /^https:\/\/\S+$/, message: 'Use an https URL' },
      { key: 'authHeaderName', label: 'Auth header name', placeholder: 'Authorization' },
      { key: 'authHeaderValue', label: 'Auth header value', type: 'password' },
    ],
  },
  SMTP: {
    label: 'SMTP email',
    purpose: 'Send email steps from automations and scheduled reports through your mail server.',
    authType: () => 'smtp',
    fields: [
      { key: 'host', label: 'Host', required: true, placeholder: 'smtp.example.com' },
      { key: 'port', label: 'Port', type: 'number', placeholder: '587', pattern: /^\d{1,5}$/, message: 'Enter a port number' },
      { key: 'user', label: 'Username' },
      { key: 'password', label: 'Password', type: 'password' },
      { key: 'from', label: 'From address', type: 'email', required: true, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, message: 'Enter an email address', placeholder: 'orders@example.com' },
    ],
  },
  GOOGLE_SHEETS: { label: 'Google Sheets', purpose: 'Append leads, orders and flow responses to a spreadsheet.', oauth: { slug: 'google-sheets' } },
};

export const MAPPING_EXAMPLE = JSON.stringify(
  { eventType: { path: 'event', map: { 'order.created': 'order.created' } }, externalEventId: 'id', contact: { phone: 'customer.phone', firstName: 'customer.name' }, order: { id: 'order.id', amount: 'order.total', currency: 'order.currency' } },
  null,
  2,
);

export function providerLabel(id: string): string {
  return PROVIDERS[id as ProviderId]?.label ?? id.toLowerCase().replace(/_/g, ' ');
}
