import { orderEventPayload } from '../../commerce-event-payload';
import {
  codOrderPayload,
  fulfillmentEventPayload,
  fulfillmentPayload,
  prepaidOrderPayload,
  refundPayload,
} from '../../testing/shopify-fixtures';
import { detectCod } from './shopify-order.parser';
import { parseShopifyWebhook } from './shopify.parser';

const parse = (topic: string, body: Record<string, unknown>) =>
  parseShopifyWebhook(body, { 'x-shopify-topic': topic, 'x-shopify-webhook-id': `wh-${topic}` });

describe('detectCod', () => {
  it.each([
    [['Cash on Delivery (COD)'], 'pending', true],
    [['cash_on_delivery'], 'pending', true],
    [['gokwik_cod'], 'pending', true],
    [['COD'], 'paid', true],
    [['manual'], 'pending', true],
    [['manual'], 'paid', false],
    [['Razorpay Secure (UPI, Cards, Wallets, NetBanking)'], 'paid', false],
    [['codapay'], 'pending', false],
    [[], 'pending', false],
  ])('%j with %s is cod=%s', (gateways, financial, expected) => {
    expect(detectCod({ payment_gateway_names: gateways, financial_status: financial }).isCod).toBe(
      expected,
    );
  });

  it('falls back to the legacy gateway field', () => {
    expect(detectCod({ gateway: 'Cash on Delivery' })).toEqual({
      gateway: 'Cash on Delivery',
      isCod: true,
    });
  });
});

describe('Shopify order topics', () => {
  it('normalizes orders/create with full commerce details', () => {
    const [event] = parse('orders/create', codOrderPayload());
    expect(event.eventType).toBe('order.created');
    expect(event.contact).toMatchObject({ phone: '+919876500001', firstName: 'Priya' });
    expect(event.order).toMatchObject({
      id: '5612345678901',
      number: '#1042',
      amount: 1499,
      currency: 'INR',
      paymentGateway: 'Cash on Delivery (COD)',
      isCod: true,
      financialStatus: 'pending',
      shippingCity: 'Bengaluru',
      shippingPincode: '560001',
      discountCodes: ['WELCOME10'],
      customerLocale: 'en-IN',
      checkoutToken: 'c1a2b3c4d5e6f7',
    });
    expect(event.order?.items?.[0]).toMatchObject({ sku: 'CBK-01', variantId: '44012345678901' });
    const payload = orderEventPayload(
      { contactId: 'c1', integrationId: 'i1', provider: 'SHOPIFY' },
      event.order!,
    );
    expect(payload).toMatchObject({
      orderId: '5612345678901',
      isCod: true,
      shippingAddress: { city: 'Bengaluru', pincode: '560001' },
      trackingUrl: null,
      lineItems: payload.items,
    });
  });

  it('marks prepaid orders as not COD', () => {
    expect(parse('orders/create', prepaidOrderPayload())[0].order?.isCod).toBe(false);
  });

  it('maps orders/cancelled with the cancel reason', () => {
    const [event] = parse(
      'orders/cancelled',
      codOrderPayload({ cancelled_at: '2026-11-30T12:00:00+05:30', cancel_reason: 'customer' }),
    );
    expect(event.eventType).toBe('order.cancelled');
    expect(event.order?.cancelReason).toBe('customer');
    expect(event.occurredAt.toISOString()).toBe('2026-11-30T06:30:00.000Z');
  });

  it('maps orders/fulfilled to order.shipped with tracking from the last fulfillment', () => {
    const [event] = parse(
      'orders/fulfilled',
      codOrderPayload({ fulfillment_status: 'fulfilled', fulfillments: [fulfillmentPayload()] }),
    );
    expect(event.eventType).toBe('order.shipped');
    expect(event.order).toMatchObject({
      trackingNumber: '1490811234567',
      trackingUrl: 'https://www.delhivery.com/track/package/1490811234567',
      carrier: 'Delhivery',
    });
  });
});

describe('Shopify fulfillment topics', () => {
  it('maps fulfillments/create to order.shipped with the destination contact', () => {
    const [event] = parse('fulfillments/create', fulfillmentPayload());
    expect(event.eventType).toBe('order.shipped');
    expect(event.contact).toMatchObject({ phone: '+919876500001', email: 'priya@example.com' });
    expect(event.order).toMatchObject({
      id: '5612345678901',
      number: '#1042',
      carrier: 'Delhivery',
      fulfillmentId: '4912345678901',
      shippingPincode: '560001',
    });
  });

  it('maps fulfillments/update shipment statuses', () => {
    const delivered = parse(
      'fulfillments/update',
      fulfillmentPayload({ shipment_status: 'delivered' }),
    );
    expect(delivered[0].eventType).toBe('order.delivered');
    const ofd = parse(
      'fulfillments/update',
      fulfillmentPayload({ shipment_status: 'out_for_delivery' }),
    );
    expect(ofd[0].eventType).toBe('order.out_for_delivery');
    const transit = parse(
      'fulfillments/update',
      fulfillmentPayload({ shipment_status: 'in_transit' }),
    );
    expect(transit[0].eventType).toBe('order.shipped');
    const untracked = parse(
      'fulfillments/update',
      fulfillmentPayload({
        shipment_status: 'in_transit',
        tracking_number: null,
        tracking_numbers: [],
      }),
    );
    expect(untracked).toEqual([]);
    expect(parse('fulfillments/create', fulfillmentPayload({ status: 'cancelled' }))).toEqual([]);
  });

  it('maps fulfillment_events/create milestones without customer details', () => {
    const [event] = parse('fulfillment_events/create', fulfillmentEventPayload('delivered'));
    expect(event).toMatchObject({ eventType: 'order.delivered', contact: {} });
    expect(event.order).toMatchObject({ id: '5612345678901', shipmentStatus: 'delivered' });
    expect(parse('fulfillment_events/create', fulfillmentEventPayload('in_transit'))).toEqual([]);
  });

  it('maps refunds/create with the refunded amount', () => {
    const [event] = parse('refunds/create', refundPayload());
    expect(event.eventType).toBe('refund.created');
    expect(event.order).toMatchObject({
      id: '5612345678901',
      refundId: '9312345678901',
      refundAmount: 1349,
      currency: 'INR',
    });
    expect(event.order?.items?.[0]).toMatchObject({ name: 'Cold Brew Coffee Kit', quantity: 1 });
  });
});
