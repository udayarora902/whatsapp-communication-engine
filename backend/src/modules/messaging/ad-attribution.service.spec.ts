import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AdAttributionService } from './ad-attribution.service';

const ORG = '11111111-1111-4111-8111-111111111111';
const CONTACT = '22222222-2222-4222-8222-222222222222';
const CONVERSATION = '33333333-3333-4333-8333-333333333333';

function setup(opts: { match?: boolean; duplicate?: boolean; org?: boolean } = {}) {
  const prisma = {
    organization: {
      findFirst: jest.fn(async () =>
        opts.org === false ? null : { settings: { attribution: { adWindowDays: 3 } } },
      ),
    },
    $queryRaw: jest.fn(async () =>
      opts.match === false ? [] : [{ id: CONVERSATION, sourceId: 'ad-1' }],
    ),
    adConversion: { createMany: jest.fn(async () => ({ count: opts.duplicate ? 0 : 1 })) },
  };
  const events = { publish: jest.fn() };
  const service = new AdAttributionService(
    prisma as unknown as PrismaService,
    events as unknown as DomainEventPublisher,
  );
  return { service, prisma, events };
}

const order = {
  contactId: CONTACT,
  orderId: 'order-1',
  amount: '1,499.50',
  currency: 'inr',
  orderAt: new Date('2026-12-08T10:00:00Z'),
};

describe('AdAttributionService.attributeOrder', () => {
  it('credits the latest referred conversation and emits ad.conversion', async () => {
    const { service, prisma, events } = setup();
    await expect(service.attributeOrder(ORG, order)).resolves.toBe('ad-1');
    expect(prisma.adConversion.createMany).toHaveBeenCalledWith({
      data: {
        organizationId: ORG,
        sourceId: 'ad-1',
        conversationId: CONVERSATION,
        contactId: CONTACT,
        orderId: 'order-1',
        revenueMinor: 149950,
        currency: 'INR',
      },
      skipDuplicates: true,
    });
    expect(events.publish).toHaveBeenCalledWith('ad.conversion', ORG, {
      sourceId: 'ad-1',
      conversationId: CONVERSATION,
      contactId: CONTACT,
      orderId: 'order-1',
      revenueMinor: 149950,
      currency: 'INR',
    });
    // The window comes from settings.attribution.adWindowDays and is bound into the query.
    const sql = (prisma.$queryRaw.mock.calls[0] as unknown[])[0] as { values: unknown[] };
    expect(sql.values).toContain('2026-12-05T10:00:00.000Z');
    expect(sql.values).toContain('2026-12-08T10:00:00.000Z');
  });

  it('does not emit when the order was already credited', async () => {
    const { service, events } = setup({ duplicate: true });
    await expect(service.attributeOrder(ORG, order)).resolves.toBeNull();
    expect(events.publish).not.toHaveBeenCalled();
  });

  it('skips orders without a qualifying conversation, amount or organization', async () => {
    const none = setup({ match: false });
    await expect(none.service.attributeOrder(ORG, order)).resolves.toBeNull();
    expect(none.prisma.adConversion.createMany).not.toHaveBeenCalled();

    const free = setup();
    await expect(free.service.attributeOrder(ORG, { ...order, amount: 0 })).resolves.toBeNull();
    expect(free.prisma.$queryRaw).not.toHaveBeenCalled();

    const gone = setup({ org: false });
    await expect(gone.service.attributeOrder(ORG, order)).resolves.toBeNull();
    expect(gone.prisma.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('AdAttributionService.totalsBySource', () => {
  it('folds currency rows into per source totals', async () => {
    const { service, prisma } = setup();
    prisma.$queryRaw.mockResolvedValueOnce([
      { sourceId: 'ad-1', currency: 'INR', conversions: 2, revenue: BigInt(5000) },
      { sourceId: 'ad-1', currency: 'USD', conversions: 1, revenue: BigInt(1200) },
    ] as never);
    const totals = await service.totalsBySource(ORG, new Date(0), new Date());
    expect(totals.get('ad-1')).toEqual({
      conversions: 3,
      revenue: [
        { currency: 'INR', revenueMinor: 5000 },
        { currency: 'USD', revenueMinor: 1200 },
      ],
    });
  });
});
