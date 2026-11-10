import { createHmac } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { HttpClientService } from '../../../infra/http/http-client.service';
import { GenericWebhookConnector } from './generic-webhook/generic-webhook.connector';
import { RazorpayConnector } from './razorpay/razorpay.connector';
import { assertShopDomain, ShopifyConnector, shopifyQueryHmac } from './shopify/shopify.connector';
import { verifyStripeSignature } from './stripe/stripe.connector';
import { WooCommerceConnector } from './woocommerce/woocommerce.connector';

const http = {} as HttpClientService;
const body = Buffer.from(JSON.stringify({ id: 1, total: '10.00' }));
const secret = 'test-secret-value';
const b64 = (payload: Buffer | string) =>
  createHmac('sha256', secret).update(payload).digest('base64');
const hex = (payload: Buffer | string) =>
  createHmac('sha256', secret).update(payload).digest('hex');

describe('Shopify signatures', () => {
  const connector = new ShopifyConnector(http, new ConfigService({}));

  it('accepts a valid X-Shopify-Hmac-Sha256 and rejects tampering', () => {
    expect(connector.verifyWebhook(body, { 'x-shopify-hmac-sha256': b64(body) }, secret)).toBe(
      true,
    );
    expect(
      connector.verifyWebhook(
        Buffer.from('{"id":2}'),
        { 'x-shopify-hmac-sha256': b64(body) },
        secret,
      ),
    ).toBe(false);
    expect(connector.verifyWebhook(body, {}, secret)).toBe(false);
    expect(connector.verifyWebhook(body, { 'x-shopify-hmac-sha256': hex(body) }, secret)).toBe(
      false,
    );
  });

  it('computes the OAuth query hmac over sorted params without hmac', () => {
    const query = { shop: 'demo.myshopify.com', code: 'abc', timestamp: '1700000000', state: 's' };
    const expected = hex('code=abc&shop=demo.myshopify.com&state=s&timestamp=1700000000');
    expect(shopifyQueryHmac({ ...query, hmac: 'ignored' }, secret)).toBe(expected);
  });

  it('validates shop domains', () => {
    expect(assertShopDomain('Demo-Store.myshopify.com')).toBe('demo-store.myshopify.com');
    expect(() => assertShopDomain('evil.com')).toThrow();
    expect(() => assertShopDomain('demo.myshopify.com.evil.com')).toThrow();
  });
});

describe('WooCommerce signatures', () => {
  const connector = new WooCommerceConnector(http);
  it('verifies base64 HMAC in X-WC-Webhook-Signature', () => {
    expect(connector.verifyWebhook(body, { 'x-wc-webhook-signature': b64(body) }, secret)).toBe(
      true,
    );
    expect(connector.verifyWebhook(body, { 'x-wc-webhook-signature': b64('other') }, secret)).toBe(
      false,
    );
  });
});

describe('Razorpay signatures', () => {
  const connector = new RazorpayConnector(http);
  it('verifies hex HMAC in X-Razorpay-Signature', () => {
    expect(connector.verifyWebhook(body, { 'x-razorpay-signature': hex(body) }, secret)).toBe(true);
    expect(connector.verifyWebhook(body, { 'x-razorpay-signature': b64(body) }, secret)).toBe(
      false,
    );
    expect(connector.verifyWebhook(body, { 'x-razorpay-signature': hex(body) }, 'wrong')).toBe(
      false,
    );
  });
});

describe('Stripe signatures', () => {
  const now = 1_700_000_000;
  const sign = (t: number) => hex(`${t}.${body.toString()}`);

  it('accepts a valid header within tolerance', () => {
    expect(verifyStripeSignature(body, `t=${now},v1=${sign(now)}`, secret, now + 100)).toBe(true);
  });

  it('accepts when any of several v1 signatures matches', () => {
    expect(verifyStripeSignature(body, `t=${now},v1=deadbeef,v1=${sign(now)}`, secret, now)).toBe(
      true,
    );
  });

  it('rejects timestamps outside the 5 minute tolerance', () => {
    expect(verifyStripeSignature(body, `t=${now},v1=${sign(now)}`, secret, now + 301)).toBe(false);
    expect(verifyStripeSignature(body, `t=${now},v1=${sign(now)}`, secret, now - 301)).toBe(false);
  });

  it('rejects malformed or mismatched headers', () => {
    expect(verifyStripeSignature(body, undefined, secret, now)).toBe(false);
    expect(verifyStripeSignature(body, `v1=${sign(now)}`, secret, now)).toBe(false);
    expect(verifyStripeSignature(body, `t=${now},v1=${sign(now - 1)}`, secret, now)).toBe(false);
  });
});

describe('Generic webhook verification', () => {
  const connector = new GenericWebhookConnector();
  const token = 'a-very-long-shared-token';

  it('compares X-Webhook-Token in constant time', () => {
    expect(connector.verifyWebhook(body, { 'x-webhook-token': token }, token, {})).toBe(true);
    expect(connector.verifyWebhook(body, { 'x-webhook-token': `${token}x` }, token, {})).toBe(
      false,
    );
    expect(connector.verifyWebhook(body, {}, token, {})).toBe(false);
  });

  it('uses HMAC when a signature header is configured', () => {
    const sig = createHmac('sha256', token).update(body).digest('hex');
    const config = { signatureHeader: 'X-Signature' };
    expect(connector.verifyWebhook(body, { 'x-signature': sig }, token, config)).toBe(true);
    expect(connector.verifyWebhook(body, { 'x-webhook-token': token }, token, config)).toBe(false);
  });
});
