import {
  asDate,
  asNumber,
  asRecord,
  asString,
  NormalizedContact,
  NormalizedEventType,
  NormalizedIntegrationEvent,
  NormalizedOrder,
  NormalizedOrderItem,
} from '../connector.interface';

// Gateways Indian storefronts use for cash on delivery: "Cash on Delivery (COD)", "gokwik_cod",
// "COD", "cash_on_delivery". The word boundary check keeps names such as "codapay" out.
const COD_PATTERN = /(^|[^a-z])(cod|cash[ _]on[ _]delivery)([^a-z]|$)/i;
const FAILED_FULFILLMENT_STATUSES = new Set(['cancelled', 'error', 'failure']);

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
      sku: asString(record.sku),
      variantId: asString(record.variant_id),
      productId: asString(record.product_id),
    };
  });
}

function gatewayNames(order: Record<string, unknown>): string[] {
  const names = Array.isArray(order.payment_gateway_names)
    ? order.payment_gateway_names.filter((g): g is string => typeof g === 'string' && g.length > 0)
    : [];
  const legacy = asString(order.gateway);
  return legacy && !names.includes(legacy) ? [...names, legacy] : names;
}

// A COD order either names a COD gateway, or is a pending order paid through the manual gateway
// (the default for stores that run COD without a dedicated app).
export function detectCod(order: Record<string, unknown>): { gateway?: string; isCod: boolean } {
  const gateways = gatewayNames(order);
  const pendingManual =
    asString(order.financial_status) === 'pending' &&
    gateways.some((g) => g.trim().toLowerCase() === 'manual');
  return {
    gateway: gateways[0],
    isCod: gateways.some((g) => COD_PATTERN.test(g)) || pendingManual,
  };
}

function lastFulfillment(order: Record<string, unknown>): Record<string, unknown> {
  const list = Array.isArray(order.fulfillments) ? order.fulfillments : [];
  return asRecord(list[list.length - 1]);
}

function firstOf(value: unknown): string | undefined {
  return Array.isArray(value) ? asString(value[0]) : undefined;
}

// Tracking fields as Shopify sends them on a fulfillment object.
export function trackingOf(fulfillment: Record<string, unknown>) {
  return {
    trackingNumber: asString(fulfillment.tracking_number) ?? firstOf(fulfillment.tracking_numbers),
    trackingUrl: asString(fulfillment.tracking_url) ?? firstOf(fulfillment.tracking_urls),
    carrier: asString(fulfillment.tracking_company),
    fulfillmentId: asString(fulfillment.id),
    shipmentStatus: asString(fulfillment.shipment_status),
  };
}

export function shopifyOrder(order: Record<string, unknown>, fallbackId: string): NormalizedOrder {
  const shipping = asRecord(order.shipping_address);
  const cod = detectCod(order);
  const discounts = Array.isArray(order.discount_codes) ? order.discount_codes : [];
  return {
    id: asString(order.id) ?? fallbackId,
    number: asString(order.name) ?? asString(order.order_number),
    name: asString(order.name),
    amount: asNumber(order.total_price),
    currency: asString(order.currency) ?? 'USD',
    items: shopifyItems(order.line_items),
    status: asString(order.fulfillment_status) ?? asString(order.financial_status),
    paymentGateway: cod.gateway,
    isCod: cod.isCod,
    financialStatus: asString(order.financial_status),
    shippingCity: asString(shipping.city),
    shippingPincode: asString(shipping.zip),
    discountCodes: discounts.map((d) => asString(asRecord(d).code)).filter((c): c is string => !!c),
    customerLocale: asString(order.customer_locale),
    checkoutToken: asString(order.checkout_token),
    cancelReason: asString(order.cancel_reason),
    ...trackingOf(lastFulfillment(order)),
  };
}

export function orderTopicEvent(
  eventType: NormalizedEventType,
  topic: string,
  payload: Record<string, unknown>,
  externalEventId: string,
  contact: NormalizedContact,
): NormalizedIntegrationEvent {
  return {
    externalEventId,
    eventType,
    occurredAt: asDate(payload.cancelled_at ?? payload.updated_at ?? payload.created_at),
    contact,
    order: shopifyOrder(payload, externalEventId),
    raw: { topic, ...payload },
  };
}

function destinationContact(fulfillment: Record<string, unknown>): NormalizedContact {
  const destination = asRecord(fulfillment.destination);
  return {
    phone: asString(destination.phone),
    email: asString(fulfillment.email),
    firstName: asString(destination.first_name),
    lastName: asString(destination.last_name),
  };
}

// Fulfillment payloads carry the order id but not the order total. The order name is derived
// from the fulfillment name ("#1001.1" belongs to order "#1001").
function fulfillmentOrder(f: Record<string, unknown>, fallbackId: string): NormalizedOrder {
  const destination = asRecord(f.destination);
  const name = asString(f.name)?.replace(/\.\d+$/, '');
  return {
    id: asString(f.order_id) ?? fallbackId,
    number: name,
    name,
    amount: 0,
    currency: 'USD',
    items: shopifyItems(f.line_items),
    status: asString(f.shipment_status) ?? asString(f.status),
    shippingCity: asString(destination.city),
    shippingPincode: asString(destination.zip),
    ...trackingOf(f),
  };
}

function eventTypeForShipment(status: string | undefined): NormalizedEventType | null {
  if (status === 'delivered') return 'order.delivered';
  if (status === 'out_for_delivery') return 'order.out_for_delivery';
  return null;
}

// fulfillments/create announces a shipment. fulfillments/update reports courier progress through
// shipment_status; updates without a delivery milestone re-announce the shipment, which the
// per order dedupe in automation turns into a no-op when the first announcement already ran.
export function fulfillmentTopicEvent(
  topic: string,
  payload: Record<string, unknown>,
  externalEventId: string,
): NormalizedIntegrationEvent[] {
  const status = asString(payload.status);
  if (status && FAILED_FULFILLMENT_STATUSES.has(status)) {
    return [];
  }
  const milestone = eventTypeForShipment(asString(payload.shipment_status));
  if (topic === 'fulfillments/update' && !milestone && !trackingOf(payload).trackingNumber) {
    return [];
  }
  return [
    {
      externalEventId,
      eventType: milestone ?? 'order.shipped',
      occurredAt: asDate(payload.updated_at ?? payload.created_at),
      contact: destinationContact(payload),
      order: fulfillmentOrder(payload, externalEventId),
      raw: { topic, fulfillmentId: asString(payload.id), orderId: asString(payload.order_id) },
    },
  ];
}

// fulfillment_events/create carries a single courier milestone and no customer details.
export function fulfillmentMilestoneEvent(
  topic: string,
  payload: Record<string, unknown>,
  externalEventId: string,
): NormalizedIntegrationEvent[] {
  const eventType = eventTypeForShipment(asString(payload.status));
  if (!eventType) {
    return [];
  }
  return [
    {
      externalEventId,
      eventType,
      occurredAt: asDate(payload.happened_at ?? payload.created_at),
      contact: {},
      order: {
        id: asString(payload.order_id) ?? externalEventId,
        amount: 0,
        currency: 'USD',
        status: asString(payload.status),
        fulfillmentId: asString(payload.fulfillment_id),
        shipmentStatus: asString(payload.status),
        shippingCity: asString(payload.city),
        shippingPincode: asString(payload.zip),
      },
      raw: { topic, orderId: asString(payload.order_id) },
    },
  ];
}

export function refundTopicEvent(
  topic: string,
  payload: Record<string, unknown>,
  externalEventId: string,
): NormalizedIntegrationEvent[] {
  const transactions = (Array.isArray(payload.transactions) ? payload.transactions : [])
    .map(asRecord)
    .filter((t) => asString(t.kind) === 'refund' && asString(t.status) !== 'failure');
  const refundAmount = transactions.reduce((sum, t) => sum + asNumber(t.amount), 0);
  const lines = Array.isArray(payload.refund_line_items) ? payload.refund_line_items : [];
  return [
    {
      externalEventId,
      eventType: 'refund.created',
      occurredAt: asDate(payload.processed_at ?? payload.created_at),
      contact: {},
      order: {
        id: asString(payload.order_id) ?? externalEventId,
        amount: refundAmount,
        currency: asString(transactions[0]?.currency) ?? 'USD',
        items: shopifyItems(
          lines.map((l) => ({ ...asRecord(asRecord(l).line_item), ...asRecord(l) })),
        ),
        refundId: asString(payload.id),
        refundAmount: Math.round(refundAmount * 100) / 100,
        paymentGateway: asString(transactions[0]?.gateway),
      },
      raw: { topic, refundId: asString(payload.id), note: asString(payload.note) },
    },
  ];
}
