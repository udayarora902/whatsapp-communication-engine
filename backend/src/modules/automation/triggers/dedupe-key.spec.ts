import { computeDedupeKey, lifetimeDedupePart } from './dedupe-key';

describe('dedupe keys', () => {
  const at = (iso: string) => new Date(iso);

  it('dedupes order events per order for the lifetime of the workflow', () => {
    const first = computeDedupeKey({
      workflowId: 'wf',
      eventName: 'order.shipped',
      payload: { orderId: '42', fulfillmentId: 'f1' },
      occurredAt: at('2026-12-01T00:00:00Z'),
    });
    const later = computeDedupeKey({
      workflowId: 'wf',
      eventName: 'order.shipped',
      payload: { orderId: '42', fulfillmentId: 'f2' },
      occurredAt: at('2026-12-02T09:00:00Z'),
    });
    expect(first).toBe('wf:order.shipped:orderId=42');
    expect(later).toBe(first);
  });

  it('uses the refund id for refunds and keeps windows for other events', () => {
    expect(lifetimeDedupePart('refund.created', { orderId: '42', refundId: 'r1' })).toBe(
      'refundId=r1',
    );
    expect(lifetimeDedupePart('contact.created', { contactId: 'c' })).toBeNull();
    const a = computeDedupeKey({
      workflowId: 'wf',
      eventName: 'contact.created',
      payload: { contactId: 'c' },
      occurredAt: at('2026-12-01T00:00:00Z'),
    });
    const b = computeDedupeKey({
      workflowId: 'wf',
      eventName: 'contact.created',
      payload: { contactId: 'c' },
      occurredAt: at('2026-12-01T00:05:00Z'),
    });
    expect(a).not.toBe(b);
  });
});
