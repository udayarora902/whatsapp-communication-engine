import { HttpClientService } from '../../../infra/http/http-client.service';
import { RazorpayPaymentProvider } from './razorpay-payment.provider';
import { StripePaymentProvider } from './stripe-payment.provider';

const org = { id: 'org-1', name: 'Acme' };
const plan = {
  key: 'growth',
  name: 'Growth',
  currency: 'INR',
  priceMonthlyMinor: 9999,
  priceAnnualMinor: 99990,
};
const context = {
  invoiceId: 'inv-1',
  amountMinor: 11799,
  successUrl: 'https://app.example.com/ok',
  cancelUrl: 'https://app.example.com/cancel',
};

function mockHttp(body: unknown, status = 200) {
  const requestJson = jest.fn().mockResolvedValue({ status, headers: {}, body, rawBody: '' });
  return { http: { requestJson } as unknown as HttpClientService, requestJson };
}

describe('payment provider checkout contracts', () => {
  const saved = { ...process.env };

  beforeEach(() => {
    process.env.RAZORPAY_KEY_ID = 'rzp_key';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_secret';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'rzp_hook';
    process.env.STRIPE_SECRET_KEY = 'sk_test_1';
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_1';
  });

  afterEach(() => {
    process.env = { ...saved };
  });

  it('creates a Razorpay payment link with basic auth and the invoice total', async () => {
    const { http, requestJson } = mockHttp({ id: 'plink_1', short_url: 'https://rzp.io/i/x' });
    const session = await new RazorpayPaymentProvider(http).createCheckoutSession(
      org,
      plan,
      'MONTHLY',
      context,
    );
    expect(session).toEqual({ url: 'https://rzp.io/i/x', externalId: 'plink_1' });
    expect(requestJson).toHaveBeenCalledWith('https://api.razorpay.com/v1/payment_links', {
      method: 'POST',
      headers: { authorization: `Basic ${Buffer.from('rzp_key:rzp_secret').toString('base64')}` },
      body: {
        amount: 11799,
        currency: 'INR',
        description: 'Growth plan (monthly) for Acme',
        reference_id: 'inv-1',
        callback_url: 'https://app.example.com/ok',
        callback_method: 'get',
        notes: {
          organizationId: 'org-1',
          invoiceId: 'inv-1',
          planKey: 'growth',
          interval: 'MONTHLY',
        },
      },
      timeoutMs: 10000,
    });
  });

  it('rejects a Razorpay error response', async () => {
    const { http } = mockHttp({ error: { code: 'BAD_REQUEST_ERROR' } }, 400);
    await expect(
      new RazorpayPaymentProvider(http).createCheckoutSession(org, plan, 'MONTHLY', context),
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  });

  it('creates a Stripe checkout session with a form encoded body', async () => {
    const { http, requestJson } = mockHttp({ id: 'cs_1', url: 'https://checkout.stripe.com/c/1' });
    const session = await new StripePaymentProvider(http).createCheckoutSession(
      org,
      plan,
      'ANNUAL',
      context,
    );
    expect(session).toEqual({ url: 'https://checkout.stripe.com/c/1', externalId: 'cs_1' });
    const [url, options] = requestJson.mock.calls[0];
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(options).toMatchObject({
      method: 'POST',
      headers: {
        authorization: 'Bearer sk_test_1',
        'content-type': 'application/x-www-form-urlencoded',
      },
      timeoutMs: 10000,
    });
    expect(Object.fromEntries(new URLSearchParams(options.body as string))).toEqual({
      mode: 'payment',
      success_url: 'https://app.example.com/ok',
      cancel_url: 'https://app.example.com/cancel',
      client_reference_id: 'inv-1',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'inr',
      'line_items[0][price_data][unit_amount]': '11799',
      'line_items[0][price_data][product_data][name]': 'Growth plan (annual)',
      'metadata[organizationId]': 'org-1',
      'metadata[invoiceId]': 'inv-1',
      'metadata[planKey]': 'growth',
      'metadata[interval]': 'ANNUAL',
      'payment_intent_data[metadata][organizationId]': 'org-1',
      'payment_intent_data[metadata][invoiceId]': 'inv-1',
    });
  });
});
