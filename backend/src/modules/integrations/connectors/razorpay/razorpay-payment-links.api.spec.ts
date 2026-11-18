import { HttpClientService } from '../../../../infra/http/http-client.service';
import { paymentLinkPaidPayload } from '../../testing/shopify-fixtures';
import { parseRazorpayWebhook } from './razorpay.connector';
import {
  paymentLinkRequest,
  RAZORPAY_PAYMENT_LINKS_URL,
  RazorpayPaymentLinksApi,
} from './razorpay-payment-links.api';

const CREDS = { keyId: 'rzp_test_key', keySecret: 'secret_value' };
const INPUT = {
  amount: 1424.05,
  currency: 'INR',
  referenceId: '5612345678901',
  customer: { name: 'Priya Sharma', contact: '+919876500001', email: undefined },
  expiresInHours: 24,
  notes: { orderId: '5612345678901', shopifyIntegrationId: 'int-1' },
};

function setup(...responses: Array<{ status: number; body?: unknown }>) {
  const requestJson = jest.fn();
  for (const response of responses) {
    requestJson.mockResolvedValueOnce({ headers: {}, rawBody: '', body: {}, ...response });
  }
  return {
    api: new RazorpayPaymentLinksApi({ requestJson } as unknown as HttpClientService),
    requestJson,
  };
}

describe('Razorpay payment links', () => {
  it('builds the request in paise with notify off and an expiry', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    expect(paymentLinkRequest(INPUT, now)).toEqual({
      amount: 142405,
      currency: 'INR',
      accept_partial: false,
      reference_id: '5612345678901',
      description: 'Payment for order 5612345678901',
      customer: { name: 'Priya Sharma', contact: '+919876500001' },
      notify: { sms: false, email: false },
      reminder_enable: false,
      notes: { orderId: '5612345678901', shopifyIntegrationId: 'int-1' },
      expire_by: now / 1000 + 24 * 3600,
    });
    expect(paymentLinkRequest({ ...INPUT, expiresInHours: 0.1 }, now).expire_by).toBe(
      now / 1000 + 16 * 60,
    );
  });

  it('posts with basic auth and returns the short url', async () => {
    const { api, requestJson } = setup({
      status: 200,
      body: {
        id: 'plink_1',
        short_url: 'https://rzp.io/i/abc',
        status: 'created',
        amount: 142405,
        currency: 'INR',
        reference_id: '5612345678901',
      },
    });
    const link = await api.createPaymentLink(CREDS, INPUT);
    expect(link).toMatchObject({
      id: 'plink_1',
      shortUrl: 'https://rzp.io/i/abc',
      amount: 1424.05,
    });
    const [url, options] = requestJson.mock.calls[0];
    expect(url).toBe(RAZORPAY_PAYMENT_LINKS_URL);
    expect(options).toMatchObject({
      method: 'POST',
      retryOnStatuses: [429],
      headers: {
        authorization: `Basic ${Buffer.from('rzp_test_key:secret_value').toString('base64')}`,
      },
    });
    expect(options.body.amount).toBe(142405);
  });

  it('returns the existing link when the reference id was already used', async () => {
    const { api, requestJson } = setup(
      {
        status: 400,
        body: { error: { code: 'BAD_REQUEST_ERROR', description: 'reference_id already exists' } },
      },
      {
        status: 200,
        body: {
          payment_links: [
            { id: 'plink_old', short_url: 'https://rzp.io/i/old', status: 'created' },
          ],
        },
      },
    );
    const link = await api.createPaymentLink(CREDS, INPUT);
    expect(link).toMatchObject({ id: 'plink_old', existing: true });
    expect(requestJson.mock.calls[1][0]).toBe(
      `${RAZORPAY_PAYMENT_LINKS_URL}?reference_id=5612345678901`,
    );
  });

  it('requires API keys', async () => {
    await expect(setup().api.createPaymentLink({}, INPUT)).rejects.toMatchObject({
      code: 'INTEGRATION_CREDENTIALS_INVALID',
    });
  });

  it('parses payment_link.paid with the order from the notes', () => {
    const [event] = parseRazorpayWebhook(
      paymentLinkPaidPayload({
        orderId: '5612345678901',
        shopifyIntegrationId: 'int-1',
        phone: '+919876500001',
      }),
      { 'x-razorpay-event-id': 'evt_1' },
    );
    expect(event).toMatchObject({
      externalEventId: 'evt_1',
      eventType: 'payment_link.paid',
      contact: { phone: '+919876500001' },
      order: { id: '5612345678901', amount: 1424.05, currency: 'INR' },
      payment: { id: 'pay_Paid001' },
      raw: { paymentLinkId: 'plink_PaidLink001', shopifyIntegrationId: 'int-1' },
    });
  });
});
