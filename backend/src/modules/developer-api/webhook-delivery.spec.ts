import { PUBLIC_WEBHOOK_EVENTS } from '../../common/events/event-names';
import { eventCatalog } from './event-catalog';
import {
  MAX_DELIVERY_ATTEMPTS,
  nextAttemptDelayMs,
  RESPONSE_BODY_LIMIT,
  truncateBody,
} from './webhook-delivery-schedule';
import { DISPATCHED_EVENTS } from './webhook-dispatch.listener';
import {
  parseSignatureHeader,
  signWebhookPayload,
  verifyWebhookSignature,
} from './webhook-signature';
import { allowPrivateWebhookTargets, assertWebhookUrl } from './webhook-target.policy';

describe('delivery backoff schedule', () => {
  it('follows 1m 5m 30m 2h 6h 12h 24h and stops after 8 attempts', () => {
    const minutes = [1, 2, 3, 4, 5, 6, 7].map((n) => (nextAttemptDelayMs(n) as number) / 60000);
    expect(minutes).toEqual([1, 5, 30, 120, 360, 720, 1440]);
    expect(MAX_DELIVERY_ATTEMPTS).toBe(8);
    expect(nextAttemptDelayMs(8)).toBeNull();
    expect(nextAttemptDelayMs(0)).toBeNull();
  });

  it('truncates response bodies to 4 KB', () => {
    expect(truncateBody('x'.repeat(5000))).toHaveLength(RESPONSE_BODY_LIMIT);
    expect(truncateBody('ok')).toBe('ok');
    expect(truncateBody(undefined)).toBeNull();
  });
});

describe('webhook signature', () => {
  const secret = 'whsec_test';
  const body = JSON.stringify({ id: 'e1', type: 'contact.created' });

  it('produces t=,v1= headers that the reference verifier accepts', () => {
    const header = signWebhookPayload(secret, body, 1_700_000_000);
    expect(header).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
    expect(parseSignatureHeader(header)?.timestamp).toBe(1_700_000_000);
    expect(verifyWebhookSignature(secret, body, header, { nowSeconds: 1_700_000_100 })).toBe(true);
  });

  it('rejects wrong secrets, modified bodies and stale timestamps', () => {
    const header = signWebhookPayload(secret, body, 1_700_000_000);
    expect(verifyWebhookSignature('other', body, header, { nowSeconds: 1_700_000_000 })).toBe(
      false,
    );
    expect(verifyWebhookSignature(secret, `${body} `, header, { nowSeconds: 1_700_000_000 })).toBe(
      false,
    );
    expect(verifyWebhookSignature(secret, body, header, { nowSeconds: 1_700_000_301 })).toBe(false);
    expect(verifyWebhookSignature(secret, body, 'garbage', { nowSeconds: 1_700_000_000 })).toBe(
      false,
    );
  });
});

describe('event dispatch catalog', () => {
  it('listens to exactly the public webhook events', () => {
    expect([...DISPATCHED_EVENTS].sort()).toEqual([...PUBLIC_WEBHOOK_EVENTS].sort());
    expect(eventCatalog().events.map((e) => e.type)).toEqual(PUBLIC_WEBHOOK_EVENTS);
  });
});

describe('webhook target policy', () => {
  const original = { env: process.env.NODE_ENV, flag: process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS };
  afterEach(() => {
    process.env.NODE_ENV = original.env;
    process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS = original.flag;
  });

  it('blocks private and non https targets by default', async () => {
    process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS = 'false';
    await expect(assertWebhookUrl('http://example.com/hook')).rejects.toThrow('https');
    await expect(assertWebhookUrl('https://127.0.0.1/hook')).rejects.toThrow('public');
  });

  it('honours the escape hatch only under NODE_ENV=test', () => {
    process.env.WEBHOOK_ALLOW_PRIVATE_TARGETS = 'true';
    process.env.NODE_ENV = 'production';
    expect(allowPrivateWebhookTargets()).toBe(false);
    process.env.NODE_ENV = 'test';
    expect(allowPrivateWebhookTargets()).toBe(true);
  });
});
