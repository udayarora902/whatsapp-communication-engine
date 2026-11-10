import {
  asDate,
  asNumber,
  asRecord,
  asString,
  headerValue,
  NormalizedContact,
  NormalizedIntegrationEvent,
  NormalizedOrderItem,
  WebhookHeaders,
} from '../connector.interface';

export const SHOPIFY_TOPIC_HEADER = 'x-shopify-topic';
export const SHOPIFY_WEBHOOK_ID_HEADER = 'x-shopify-webhook-id';

export function shopifyContact(payload: Record<string, unknown>): NormalizedContact {
  const customer = asRecord(payload.customer);
  const shipping = asRecord(payload.shipping_address);
  const billing = asRecord(payload.billing_address);
  const defaultAddress = asRecord(customer.default_address);
  return {
    phone:
      asString(customer.phone) ??
      asString(shipping.phone) ??
      asString(billing.phone) ??
      asString(defaultAddress.phone) ??
      asString(payload.phone),
    email: asString(customer.email) ?? asString(payload.email),
    firstName: asString(customer.first_name) ?? asString(shipping.first_name),
    lastName: asString(customer.last_name) ?? asString(shipping.last_name),
    externalId: asString(customer.id),
  };
}

export function shopifyItems(value: unknown): NormalizedOrderItem[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((item) => {
    const record = asRecord(item);
    return {
      name: asString(record.title) ?? asString(record.name) ?? 'Item',
      quantity: asNumber(record.quantity) || 1,
      price: asNumber(record.price),
    };
  });
}

function orderEvent(
  eventType: 'order.created' | 'order.delivered',
  payload: Record<string, unknown>,
  externalEventId: string,
): NormalizedIntegrationEvent {
  return {
    externalEventId,
    eventType,
    occurredAt: asDate(payload.updated_at ?? payload.created_at),
    contact: shopifyContact(payload),
    order: {
      id: asString(payload.id) ?? externalEventId,
      number: asString(payload.name) ?? asString(payload.order_number),
      amount: asNumber(payload.total_price),
      currency: asString(payload.currency) ?? 'USD',
      items: shopifyItems(payload.line_items),
      status: asString(payload.fulfillment_status) ?? asString(payload.financial_status),
    },
    raw: {
      topic: eventType === 'order.created' ? 'orders/create' : 'orders/fulfilled',
      ...payload,
    },
  };
}

// Checkouts are tracked as custom events. The processor stores them in Redis and the abandoned
// cart cron turns the stale ones into cart.abandoned events.
function checkoutEvent(
  topic: string,
  payload: Record<string, unknown>,
  externalEventId: string,
): NormalizedIntegrationEvent {
  return {
    externalEventId,
    eventType: 'custom',
    occurredAt: asDate(payload.updated_at ?? payload.created_at),
    contact: shopifyContact(payload),
    order: {
      id: asString(payload.token) ?? asString(payload.id) ?? externalEventId,
      amount: asNumber(payload.total_price),
      currency: asString(payload.currency) ?? asString(payload.presentment_currency) ?? 'USD',
      items: shopifyItems(payload.line_items),
      status: asString(payload.completed_at) ? 'completed' : 'open',
    },
    raw: {
      topic,
      checkoutToken: asString(payload.token),
      abandonedCheckoutUrl: asString(payload.abandoned_checkout_url),
      completedAt: asString(payload.completed_at),
      createdAt: asString(payload.created_at),
    },
  };
}

export function parseShopifyWebhook(
  payload: unknown,
  headers: WebhookHeaders,
): NormalizedIntegrationEvent[] {
  const body = asRecord(payload);
  const topic = headerValue(headers, SHOPIFY_TOPIC_HEADER) ?? asString(body.topic) ?? '';
  const webhookId = headerValue(headers, SHOPIFY_WEBHOOK_ID_HEADER);
  const externalEventId =
    webhookId ?? `${topic}:${asString(body.id) ?? asString(body.token) ?? ''}`;
  switch (topic) {
    case 'orders/create':
      return [orderEvent('order.created', body, externalEventId)];
    case 'orders/fulfilled':
      return [orderEvent('order.delivered', body, externalEventId)];
    case 'checkouts/create':
    case 'checkouts/update':
      return [checkoutEvent(topic, body, externalEventId)];
    case 'customers/create':
      return [
        {
          externalEventId,
          eventType: 'customer.created',
          occurredAt: asDate(body.created_at),
          contact: {
            phone: asString(body.phone) ?? asString(asRecord(body.default_address).phone),
            email: asString(body.email),
            firstName: asString(body.first_name),
            lastName: asString(body.last_name),
            externalId: asString(body.id),
          },
          raw: { topic, ...body },
        },
      ];
    case 'app/uninstalled':
      return [
        {
          externalEventId,
          eventType: 'custom',
          occurredAt: new Date(),
          contact: {},
          raw: { topic, shopDomain: asString(body.myshopify_domain) ?? asString(body.domain) },
        },
      ];
    default:
      return [];
  }
}
