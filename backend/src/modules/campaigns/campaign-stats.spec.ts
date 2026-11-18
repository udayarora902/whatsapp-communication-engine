import {
  computeStats,
  counterFields,
  emptyStats,
  readStats,
  statusesBelow,
} from './campaign-stats';

describe('campaign stats', () => {
  it('rolls later funnel stages into earlier counters and computes rates', () => {
    const stats = computeStats({
      PENDING: 2,
      QUEUED: 3,
      SENT: 10,
      DELIVERED: 20,
      READ: 5,
      REPLIED: 5,
      FAILED: 5,
      SKIPPED: 4,
    });
    expect(stats.pending).toBe(2);
    expect(stats.queued).toBe(3);
    expect(stats.replied).toBe(5);
    expect(stats.read).toBe(10);
    expect(stats.delivered).toBe(30);
    expect(stats.sent).toBe(40);
    expect(stats.failed).toBe(5);
    expect(stats.skipped).toBe(4);
    expect(stats.deliveryRate).toBe(0.625);
    expect(stats.readRate).toBe(0.3333);
    expect(stats.replyRate).toBe(0.125);
  });

  it('returns zero rates instead of dividing by zero', () => {
    const stats = emptyStats();
    expect(stats.deliveryRate).toBe(0);
    expect(stats.readRate).toBe(0);
    expect(stats.replyRate).toBe(0);
    expect(stats.attributedRevenue).toBe(0);
  });

  it('preserves attribution fields from the previous stats', () => {
    const stats = computeStats(
      { SENT: 1 },
      {
        attributedRevenue: 99.5,
        attributedOrders: 2,
        attributedOrderIds: ['o1', 'o2'],
        attributionCurrency: 'INR',
      },
    );
    expect(stats.attributedRevenue).toBe(99.5);
    expect(stats.attributedOrders).toBe(2);
    expect(stats.attributedOrderIds).toEqual(['o1', 'o2']);
    expect(stats.attributionCurrency).toBe('INR');
  });

  it('lists the statuses a recipient may be upgraded from without touching terminal rows', () => {
    expect(statusesBelow('SENT')).toEqual(['PENDING', 'QUEUED']);
    expect(statusesBelow('READ')).toEqual(['PENDING', 'QUEUED', 'SENT', 'DELIVERED']);
    expect(statusesBelow('FAILED')).toEqual([
      'PENDING',
      'QUEUED',
      'SENT',
      'DELIVERED',
      'READ',
      'REPLIED',
    ]);
    expect(statusesBelow('PENDING')).toEqual([]);
  });

  it('reads stats JSON defensively', () => {
    expect(readStats(null)).toEqual({});
    expect(readStats([1])).toEqual({});
    expect(readStats({ sent: 3 })).toEqual({ sent: 3 });
  });

  it('adds click and conversion counters with rates against deliveries', () => {
    const stats = computeStats({ DELIVERED: 8, READ: 2 }, {}, new Date(), {
      engagement: { clicked: 9, uniqueClicks: 5, converted: 2, revenueMinor: 12_500 },
      holdoutPending: 3,
    });
    expect(stats).toMatchObject({
      clicked: 9,
      uniqueClicks: 5,
      converted: 2,
      revenueMinor: 12_500,
      clickRate: 0.5,
      conversionRate: 0.2,
      holdoutPending: 3,
    });
    expect(emptyStats()).toMatchObject({ clicked: 0, clickRate: 0, conversionRate: 0 });
    expect(emptyStats().variants).toBeUndefined();
  });

  it('never writes attribution fields back during a recompute', () => {
    const fields = counterFields(computeStats({ SENT: 1 }, { attributedRevenue: 5 }));
    expect(fields).not.toHaveProperty('attributedRevenue');
    expect(fields).not.toHaveProperty('attributedOrderIds');
    expect(fields).toHaveProperty('sent', 1);
  });
});
