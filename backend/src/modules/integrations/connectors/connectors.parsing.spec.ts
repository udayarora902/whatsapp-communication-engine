import { applyMapping, GenericWebhookMapping } from './generic-webhook/generic-webhook.connector';
import { parseRazorpayWebhook } from './razorpay/razorpay.connector';
import { parseShopifyWebhook } from './shopify/shopify.parser';
import { parseStripeWebhook } from './stripe/stripe.connector';
import { parseWooCommerceWebhook } from './woocommerce/woocommerce.connector';

describe('Shopify parsing', () => {
  const order = {
    id: 820982911946154500,
    name: '#1001',
    total_price: '199.50',
    currency: 'INR',
    created_at: '2026-01-01T10:00:00Z',
    customer: { id: 115310627314723950, email: 'a@example.com', first_name: 'Asha', phone: null },
    shipping_address: { phone: '+919876543210' },
    line_items: [{ title: 'Tea', quantity: 2, price: '99.75' }],
  };

  it('maps orders/create to order.created with phone from the shipping address', () => {
    const [event] = parseShopifyWebhook(order, {
      'x-shopify-topic': 'orders/create',
      'x-shopify-webhook-id': 'wh-1',
    });
    expect(event.eventType).toBe('order.created');
    expect(event.externalEventId).toBe('wh-1');
    expect(event.contact.phone).toBe('+919876543210');
    expect(event.contact.email).toBe('a@example.com');
    expect(event.order).toMatchObject({ number: '#1001', amount: 199.5, currency: 'INR' });
    expect(event.order?.items).toEqual([
      expect.objectContaining({ name: 'Tea', quantity: 2, price: 99.75 }),
    ]);
  });

  it('prefers customer.phone when present and maps fulfilled orders to shipped', () => {
    const payload = { ...order, customer: { ...order.customer, phone: '+14155550100' } };
    const [event] = parseShopifyWebhook(payload, { 'x-shopify-topic': 'orders/fulfilled' });
    expect(event.eventType).toBe('order.shipped');
    expect(event.contact.phone).toBe('+14155550100');
  });

  it('maps checkouts to tracked custom events and customers/create', () => {
    const [checkout] = parseShopifyWebhook(
      {
        token: 'tok',
        total_price: '50',
        currency: 'INR',
        phone: '+919000000000',
        created_at: '2026-01-01T00:00:00Z',
      },
      { 'x-shopify-topic': 'checkouts/create' },
    );
    expect(checkout.eventType).toBe('custom');
    expect(checkout.raw.checkoutToken).toBe('tok');
    expect(checkout.order?.status).toBe('open');
    const [customer] = parseShopifyWebhook(
      { id: 5, phone: '+919000000001' },
      { 'x-shopify-topic': 'customers/create' },
    );
    expect(customer.eventType).toBe('customer.created');
    expect(parseShopifyWebhook({}, { 'x-shopify-topic': 'products/create' })).toEqual([]);
  });
});

describe('WooCommerce parsing', () => {
  it('maps order.created and order.completed', () => {
    const payload = {
      id: 42,
      number: '42',
      status: 'processing',
      total: '300.00',
      currency: 'INR',
      billing: { phone: '9876543210', email: 'w@example.com', first_name: 'W' },
      line_items: [{ name: 'Mug', quantity: 1, price: 300 }],
    };
    const [created] = parseWooCommerceWebhook(payload, { 'x-wc-webhook-topic': 'order.created' });
    expect(created).toMatchObject({ eventType: 'order.created', contact: { phone: '9876543210' } });
    expect(created.order?.amount).toBe(300);
    const [done] = parseWooCommerceWebhook(
      { ...payload, status: 'completed' },
      { 'x-wc-webhook-topic': 'order.completed' },
    );
    expect(done.eventType).toBe('order.delivered');
  });
});

describe('Razorpay parsing', () => {
  it('maps payment.failed with contact and amount in major units', () => {
    const [event] = parseRazorpayWebhook(
      {
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: 'pay_1',
              amount: 50000,
              currency: 'INR',
              contact: '+919876543210',
              email: 'r@example.com',
              error_description: 'Bank declined',
            },
          },
        },
      },
      { 'x-razorpay-event-id': 'evt_1' },
    );
    expect(event).toMatchObject({
      externalEventId: 'evt_1',
      eventType: 'payment.failed',
      contact: { phone: '+919876543210', email: 'r@example.com' },
      payment: { id: 'pay_1', amount: 500, currency: 'INR', reason: 'Bank declined' },
    });
    expect(parseRazorpayWebhook({ event: 'order.paid' }, {})).toEqual([]);
  });
});

describe('Stripe parsing', () => {
  it('maps payment failures and charge.succeeded', () => {
    const [failed] = parseStripeWebhook({
      id: 'evt_1',
      type: 'payment_intent.payment_failed',
      data: {
        object: {
          id: 'pi_1',
          amount: 1999,
          currency: 'usd',
          last_payment_error: { message: 'Card declined' },
          receipt_email: 's@example.com',
        },
      },
    });
    expect(failed).toMatchObject({
      eventType: 'payment.failed',
      payment: { amount: 19.99, currency: 'USD', reason: 'Card declined' },
    });
    const [invoice] = parseStripeWebhook({
      id: 'evt_2',
      type: 'invoice.payment_failed',
      data: {
        object: { id: 'in_1', amount_due: 500, currency: 'jpy', customer_phone: '+81312345678' },
      },
    });
    expect(invoice.payment?.amount).toBe(500);
    expect(invoice.contact.phone).toBe('+81312345678');
    const [captured] = parseStripeWebhook({
      id: 'evt_3',
      type: 'charge.succeeded',
      data: {
        object: {
          id: 'ch_1',
          amount: 100,
          currency: 'inr',
          billing_details: { phone: '+919000000000' },
        },
      },
    });
    expect(captured.eventType).toBe('payment.captured');
    expect(parseStripeWebhook({ type: 'customer.created', data: { object: {} } })).toEqual([]);
  });
});

describe('Generic webhook mapping', () => {
  const mapping: GenericWebhookMapping = {
    eventType: { path: '$.event', map: { purchase: 'order.created' } },
    externalEventId: '$.id',
    contact: {
      phone: '$.customer.phone',
      email: '$.customer["email"]',
      firstName: '$.customer.name',
    },
    order: {
      id: '$.order.ref',
      amount: '$.order.total',
      currency: '$.order.currency',
      items: { path: '$.order.lines', name: 'sku', quantity: 'qty', price: 'unit' },
    },
  };

  it('resolves fields through the mapping', () => {
    const event = applyMapping(
      {
        id: 'e-1',
        event: 'purchase',
        customer: { phone: '+919876543210', email: 'g@example.com', name: 'G' },
        order: {
          ref: 'o-9',
          total: '120.5',
          currency: 'INR',
          lines: [{ sku: 'A', qty: 2, unit: 60.25 }],
        },
      },
      mapping,
      'fallback',
    );
    expect(event).toMatchObject({
      externalEventId: 'e-1',
      eventType: 'order.created',
      contact: { phone: '+919876543210', email: 'g@example.com', firstName: 'G' },
      order: {
        id: 'o-9',
        amount: 120.5,
        currency: 'INR',
        items: [{ name: 'A', quantity: 2, price: 60.25 }],
      },
    });
  });

  it('falls back to custom and the fallback id', () => {
    const event = applyMapping({ event: 'unknown' }, mapping, 'fallback');
    expect(event.eventType).toBe('custom');
    expect(event.externalEventId).toBe('fallback');
    expect(applyMapping({}, { eventType: { value: 'payment.failed' } }, 'x').eventType).toBe(
      'payment.failed',
    );
  });
});
