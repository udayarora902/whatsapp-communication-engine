import { RazorpayPaymentProvider } from './razorpay-payment.provider';
import { StripePaymentProvider } from './stripe-payment.provider';
import {
  buildStripeSignatureHeader,
  hmacSha256Hex,
  verifyRazorpaySignature,
  verifyStripeSignature,
} from './webhook-signatures';

describe('Razorpay signatures', () => {
  const body = Buffer.from('{"event":"payment.captured"}');
  it('accepts a valid HMAC SHA256 hex signature and rejects tampering', () => {
    const sig = hmacSha256Hex('whsec', body);
    expect(verifyRazorpaySignature(body, sig, 'whsec')).toBe(true);
    expect(verifyRazorpaySignature(Buffer.from('{}'), sig, 'whsec')).toBe(false);
    expect(verifyRazorpaySignature(body, sig, 'other')).toBe(false);
    expect(verifyRazorpaySignature(body, undefined, 'whsec')).toBe(false);
    expect(verifyRazorpaySignature(body, 'zz', 'whsec')).toBe(false);
  });
});

describe('Stripe signatures', () => {
  const body = Buffer.from('{"type":"invoice.paid"}');
  const now = 1_800_000_000;
  it('accepts t=,v1= within tolerance', () => {
    const header = buildStripeSignatureHeader(body, 'whsec', now);
    expect(verifyStripeSignature(body, header, 'whsec', now + 60)).toBe(true);
  });
  it('rejects stale, malformed and wrong secrets', () => {
    const header = buildStripeSignatureHeader(body, 'whsec', now);
    expect(verifyStripeSignature(body, header, 'whsec', now + 301)).toBe(false);
    expect(verifyStripeSignature(body, header, 'nope', now)).toBe(false);
    expect(verifyStripeSignature(body, 'garbage', 'whsec', now)).toBe(false);
    expect(verifyStripeSignature(body, `t=${now}`, 'whsec', now)).toBe(false);
  });
});

describe('provider webhook parsing', () => {
  const http = {} as never;
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('normalizes a Razorpay payment.captured event', () => {
    process.env.RAZORPAY_KEY_ID = 'k';
    process.env.RAZORPAY_KEY_SECRET = 's';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'rzp';
    const raw = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_1',
              amount: 2999,
              currency: 'INR',
              notes: { organizationId: 'org', invoiceId: 'inv' },
            },
          },
        },
      }),
    );
    const events = new RazorpayPaymentProvider(http).parseWebhook(raw, {
      'x-razorpay-signature': hmacSha256Hex('rzp', raw),
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'invoice.paid',
      organizationId: 'org',
      invoiceId: 'inv',
      amountMinor: 2999,
    });
    expect(() =>
      new RazorpayPaymentProvider(http).parseWebhook(raw, { 'x-razorpay-signature': 'bad' }),
    ).toThrow();
  });

  it('normalizes a Stripe invoice.payment_failed event', () => {
    process.env.STRIPE_SECRET_KEY = 'sk';
    process.env.STRIPE_WEBHOOK_SECRET = 'st';
    const raw = Buffer.from(
      JSON.stringify({
        id: 'evt_1',
        type: 'invoice.payment_failed',
        data: { object: { id: 'in_1', object: 'invoice', metadata: { organizationId: 'org' } } },
      }),
    );
    const header = buildStripeSignatureHeader(raw, 'st', Math.floor(Date.now() / 1000));
    const events = new StripePaymentProvider(http).parseWebhook(raw, {
      'stripe-signature': header,
    });
    expect(events[0]).toMatchObject({
      type: 'invoice.payment_failed',
      organizationId: 'org',
      externalInvoiceId: 'in_1',
    });
  });

  it('is disabled without credentials', () => {
    delete process.env.STRIPE_SECRET_KEY;
    expect(new StripePaymentProvider(http).isEnabled()).toBe(false);
  });
});
