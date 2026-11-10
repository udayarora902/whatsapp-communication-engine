import { cronMatches, minuteKey, parseCronExpression } from './cron-matcher';
import { computeDedupeKey, eventUniquePart, scheduledDedupeKey } from './dedupe-key';
import { signWebhookBody, verifyWebhookRequest } from './webhook-signature';

describe('cron matcher', () => {
  const at = (iso: string) => new Date(iso);
  it('parses lists, ranges, steps and names', () => {
    expect(parseCronExpression('*/15 9-17 * * mon-fri')).not.toBeNull();
    expect(parseCronExpression('0 0 1,15 jan *')).not.toBeNull();
    expect(parseCronExpression('60 * * * *')).toBeNull();
    expect(parseCronExpression('* * *')).toBeNull();
    expect(parseCronExpression('5-1 * * * *')).toBeNull();
  });
  it('matches in UTC', () => {
    expect(cronMatches('*/15 * * * *', at('2026-03-02T10:30:00Z'))).toBe(true);
    expect(cronMatches('*/15 * * * *', at('2026-03-02T10:31:00Z'))).toBe(false);
    expect(cronMatches('0 9 * * 1', at('2026-03-02T09:00:00Z'))).toBe(true);
    expect(cronMatches('0 9 * * 7', at('2026-03-01T09:00:00Z'))).toBe(true);
  });
  it('uses OR semantics when both day fields are restricted', () => {
    expect(cronMatches('0 0 15 * 1', at('2026-03-02T00:00:00Z'))).toBe(true);
    expect(cronMatches('0 0 15 * 1', at('2026-03-03T00:00:00Z'))).toBe(false);
  });
  it('honours the timezone', () => {
    expect(cronMatches('30 15 * * *', at('2026-03-02T10:00:00Z'), 'Asia/Kolkata')).toBe(true);
  });
  it('truncates to the minute', () => {
    expect(minuteKey(at('2026-03-02T10:30:45.123Z'))).toBe('2026-03-02T10:30:00.000Z');
  });
});

describe('dedupe keys', () => {
  it('prefers stable identifiers', () => {
    expect(eventUniquePart({ messageId: 'm1', contactId: 'c1' })).toBe('messageId=m1');
    expect(eventUniquePart({ contactId: 'c1' })).toBe('contactId=c1');
    expect(eventUniquePart({ x: 1 })).toMatch(/^hash=/);
  });
  it('buckets by the dedupe window', () => {
    const base = { workflowId: 'w', eventName: 'contact.created', payload: { contactId: 'c' } };
    const a = computeDedupeKey({
      ...base,
      occurredAt: new Date('2026-01-01T00:00:10Z'),
      windowMinutes: 10,
    });
    const b = computeDedupeKey({
      ...base,
      occurredAt: new Date('2026-01-01T00:09:50Z'),
      windowMinutes: 10,
    });
    const c = computeDedupeKey({
      ...base,
      occurredAt: new Date('2026-01-01T00:10:01Z'),
      windowMinutes: 10,
    });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(scheduledDedupeKey('w', 'c', 'm')).toBe('w:scheduled:c:m');
  });
});

describe('webhook signature', () => {
  it('verifies HMAC and query tokens', () => {
    const body = '{"a":1}';
    const sig = signWebhookBody('s3cret', body);
    expect(verifyWebhookRequest({ secret: 's3cret', rawBody: body, signatureHeader: sig })).toBe(
      true,
    );
    expect(
      verifyWebhookRequest({ secret: 's3cret', rawBody: body, signatureHeader: `sha256=${sig}` }),
    ).toBe(true);
    expect(verifyWebhookRequest({ secret: 's3cret', rawBody: body, signatureHeader: 'bad' })).toBe(
      false,
    );
    expect(verifyWebhookRequest({ secret: 's3cret', rawBody: body, queryToken: 's3cret' })).toBe(
      true,
    );
    expect(verifyWebhookRequest({ secret: 's3cret', rawBody: body })).toBe(false);
  });
});
