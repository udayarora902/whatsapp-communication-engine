import {
  asDate,
  asNumber,
  asRecord,
  asString,
  headerValue,
  NormalizedContact,
  NormalizedIntegrationEvent,
  WebhookHeaders,
} from '../connector.interface';
import {
  fulfillmentMilestoneEvent,
  fulfillmentTopicEvent,
  orderTopicEvent,
  refundTopicEvent,
  shopifyItems,
} from './shopify-order.parser';

export { detectCod, shopifyItems } from './shopify-order.parser';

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
      return [orderTopicEvent('order.created', topic, body, externalEventId, shopifyContact(body))];
    case 'orders/cancelled':
      return [
        orderTopicEvent('order.cancelled', topic, body, externalEventId, shopifyContact(body)),
      ];
    case 'orders/fulfilled':
      return [orderTopicEvent('order.shipped', topic, body, externalEventId, shopifyContact(body))];
    case 'fulfillments/create':
    case 'fulfillments/update':
      return fulfillmentTopicEvent(topic, body, externalEventId);
    case 'fulfillment_events/create':
      return fulfillmentMilestoneEvent(topic, body, externalEventId);
    case 'refunds/create':
      return refundTopicEvent(topic, body, externalEventId);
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
    case 'products/update':
    case 'products/delete':
      return [
        {
          externalEventId,
          eventType: 'custom',
          occurredAt: asDate(body.updated_at),
          contact: {},
          raw: { topic, productId: asString(body.id) ?? asString(body.admin_graphql_api_id) },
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
