// Realistic Shopify webhook payloads (trimmed to the fields the parser reads plus neighbours)
// shared by the unit and e2e suites. Not imported by production code.

export function codOrderPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 5612345678901,
    admin_graphql_api_id: 'gid://shopify/Order/5612345678901',
    name: '#1042',
    order_number: 1042,
    email: 'priya@example.com',
    created_at: '2026-11-30T10:15:00+05:30',
    updated_at: '2026-11-30T10:15:02+05:30',
    currency: 'INR',
    total_price: '1499.00',
    subtotal_price: '1349.00',
    financial_status: 'pending',
    fulfillment_status: null,
    gateway: 'Cash on Delivery (COD)',
    payment_gateway_names: ['Cash on Delivery (COD)'],
    customer_locale: 'en-IN',
    checkout_token: 'c1a2b3c4d5e6f7',
    tags: '',
    note: null,
    discount_codes: [{ code: 'WELCOME10', amount: '150.00', type: 'percentage' }],
    customer: {
      id: 7012345678901,
      email: 'priya@example.com',
      first_name: 'Priya',
      last_name: 'Sharma',
      phone: '+919876500001',
    },
    shipping_address: {
      first_name: 'Priya',
      last_name: 'Sharma',
      address1: '12 MG Road',
      city: 'Bengaluru',
      province: 'Karnataka',
      zip: '560001',
      country_code: 'IN',
      phone: '+919876500001',
    },
    line_items: [
      {
        id: 13012345678901,
        title: 'Cold Brew Coffee Kit',
        quantity: 1,
        price: '1349.00',
        sku: 'CBK-01',
        variant_id: 44012345678901,
        product_id: 8012345678901,
      },
    ],
    fulfillments: [],
    ...overrides,
  };
}

export function prepaidOrderPayload(): Record<string, unknown> {
  return codOrderPayload({
    id: 5612345678999,
    name: '#1043',
    order_number: 1043,
    financial_status: 'paid',
    gateway: 'razorpay',
    payment_gateway_names: ['Razorpay Secure (UPI, Cards, Wallets, NetBanking)'],
  });
}

export function fulfillmentPayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 4912345678901,
    order_id: 5612345678901,
    name: '#1042.1',
    status: 'success',
    created_at: '2026-12-01T09:00:00+05:30',
    updated_at: '2026-12-01T09:00:00+05:30',
    service: 'manual',
    shipment_status: null,
    tracking_company: 'Delhivery',
    tracking_number: '1490811234567',
    tracking_numbers: ['1490811234567'],
    tracking_url: 'https://www.delhivery.com/track/package/1490811234567',
    tracking_urls: ['https://www.delhivery.com/track/package/1490811234567'],
    email: 'priya@example.com',
    destination: {
      first_name: 'Priya',
      last_name: 'Sharma',
      city: 'Bengaluru',
      zip: '560001',
      phone: '+919876500001',
    },
    line_items: [
      { id: 13012345678901, title: 'Cold Brew Coffee Kit', quantity: 1, price: '1349.00' },
    ],
    ...overrides,
  };
}

export function fulfillmentEventPayload(status: string): Record<string, unknown> {
  return {
    id: 2512345678901,
    fulfillment_id: 4912345678901,
    order_id: 5612345678901,
    status,
    message: 'Shipment update',
    happened_at: '2026-12-02T08:30:00+05:30',
    city: 'Bengaluru',
    province: 'Karnataka',
    country: 'India',
    zip: '560001',
    created_at: '2026-12-02T08:31:00+05:30',
  };
}

export function refundPayload(): Record<string, unknown> {
  return {
    id: 9312345678901,
    order_id: 5612345678901,
    created_at: '2026-12-03T12:00:00+05:30',
    processed_at: '2026-12-03T12:00:00+05:30',
    note: 'Damaged in transit',
    restock: false,
    refund_line_items: [
      {
        id: 3312345678901,
        quantity: 1,
        line_item_id: 13012345678901,
        subtotal: 1349.0,
        line_item: { id: 13012345678901, title: 'Cold Brew Coffee Kit', price: '1349.00' },
      },
    ],
    transactions: [
      {
        id: 6612345678901,
        kind: 'refund',
        status: 'success',
        gateway: 'manual',
        amount: '1349.00',
        currency: 'INR',
      },
    ],
  };
}

export function paymentLinkPaidPayload(input: {
  orderId: string;
  shopifyIntegrationId?: string;
  phone: string;
}): Record<string, unknown> {
  return {
    entity: 'event',
    event: 'payment_link.paid',
    contains: ['payment_link', 'order', 'payment'],
    created_at: 1764652800,
    payload: {
      payment_link: {
        entity: {
          id: 'plink_PaidLink001',
          amount: 142405,
          amount_paid: 142405,
          currency: 'INR',
          reference_id: input.orderId,
          status: 'paid',
          short_url: 'https://rzp.io/i/abc123',
          customer: { contact: input.phone, name: 'Priya Sharma' },
          notes: {
            orderId: input.orderId,
            ...(input.shopifyIntegrationId
              ? { shopifyIntegrationId: input.shopifyIntegrationId }
              : {}),
          },
        },
      },
      payment: {
        entity: { id: 'pay_Paid001', amount: 142405, currency: 'INR', contact: input.phone },
      },
    },
  };
}
