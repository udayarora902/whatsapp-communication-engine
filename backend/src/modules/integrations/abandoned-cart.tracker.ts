import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { NormalizedContact, NormalizedOrderItem } from './connectors/connector.interface';

export interface TrackedCheckout {
  integrationId: string;
  organizationId: string;
  checkoutId: string;
  contact: NormalizedContact;
  amount: number;
  currency: string;
  items: NormalizedOrderItem[];
  createdAt: string;
  abandonedCheckoutUrl?: string;
}

const CHECKOUT_TTL_SECONDS = 7 * 24 * 3600;
export const DEFAULT_ABANDONED_AFTER_MINUTES = 60;
export const CHECKOUT_EVENT_TYPE = 'checkout.tracked';
export const CHECKOUT_STATUS = {
  TRACKED: 'TRACKED',
  COMPLETED: 'COMPLETED',
  EMITTED: 'EMITTED',
} as const;
export type CheckoutFinalStatus = typeof CHECKOUT_STATUS.COMPLETED | typeof CHECKOUT_STATUS.EMITTED;

interface StoredCheckout {
  checkout: TrackedCheckout;
  dueAtMs: number;
}

export function checkoutEventId(checkoutId: string): string {
  return `checkout:${checkoutId}`;
}

// Open checkouts live in Redis: a sorted set ordered by the moment they count as abandoned plus
// one key per checkout with the details needed to emit the event. Each checkout is also written
// as a compact IntegrationEvent row (eventType checkout.tracked) so a Redis flush or eviction does
// not lose carts; the sweep reads both sources and the row status records the final outcome.
@Injectable()
export class AbandonedCartTracker {
  private readonly logger = new Logger(AbandonedCartTracker.name);

  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
  ) {}

  private dueKey(): string {
    return this.redis.key('integrations', 'checkouts', 'due');
  }

  private dataKey(integrationId: string, checkoutId: string): string {
    return this.redis.key('integrations', 'checkouts', integrationId, checkoutId);
  }

  private member(integrationId: string, checkoutId: string): string {
    return `${integrationId}:${checkoutId}`;
  }

  async track(checkout: TrackedCheckout, abandonedAfterMinutes: number): Promise<void> {
    const createdAt = new Date(checkout.createdAt).getTime() || Date.now();
    const dueAt = createdAt + abandonedAfterMinutes * 60 * 1000;
    await this.redis.client
      .multi()
      .zadd(this.dueKey(), dueAt, this.member(checkout.integrationId, checkout.checkoutId))
      .set(
        this.dataKey(checkout.integrationId, checkout.checkoutId),
        JSON.stringify(checkout),
        'EX',
        CHECKOUT_TTL_SECONDS,
      )
      .exec();
    const stored: StoredCheckout = { checkout, dueAtMs: dueAt };
    const payload = stored as unknown as Prisma.InputJsonValue;
    const externalEventId = checkoutEventId(checkout.checkoutId);
    await this.prisma.integrationEvent.upsert({
      where: {
        integrationId_externalEventId: { integrationId: checkout.integrationId, externalEventId },
      },
      create: {
        integrationId: checkout.integrationId,
        externalEventId,
        eventType: CHECKOUT_EVENT_TYPE,
        payload,
        status: CHECKOUT_STATUS.TRACKED,
      },
      // A checkout that already finished keeps its final status; updates only refresh open ones.
      update: { payload },
    });
  }

  async complete(
    integrationId: string,
    checkoutId: string,
    status: CheckoutFinalStatus = CHECKOUT_STATUS.COMPLETED,
  ): Promise<void> {
    await this.redis.client
      .multi()
      .zrem(this.dueKey(), this.member(integrationId, checkoutId))
      .del(this.dataKey(integrationId, checkoutId))
      .exec();
    await this.prisma.integrationEvent.updateMany({
      where: {
        integrationId,
        externalEventId: checkoutEventId(checkoutId),
        status: CHECKOUT_STATUS.TRACKED,
      },
      data: { status, processedAt: new Date() },
    });
  }

  async due(now = Date.now(), limit = 200): Promise<TrackedCheckout[]> {
    const fromRedis = await this.dueFromRedis(now, limit);
    const seen = new Set(fromRedis.map((c) => this.member(c.integrationId, c.checkoutId)));
    const fromPostgres = await this.dueFromPostgres(now, limit);
    const recovered = fromPostgres.filter(
      (c) => !seen.has(this.member(c.integrationId, c.checkoutId)),
    );
    if (recovered.length > 0) {
      this.logger.warn(`Recovered ${recovered.length} abandoned checkouts missing from Redis`);
    }
    return [...fromRedis, ...recovered];
  }

  private async dueFromRedis(now: number, limit: number): Promise<TrackedCheckout[]> {
    const members = await this.redis.client.zrangebyscore(
      this.dueKey(),
      '-inf',
      now,
      'LIMIT',
      0,
      limit,
    );
    const out: TrackedCheckout[] = [];
    for (const member of members) {
      const separator = member.indexOf(':');
      const integrationId = member.slice(0, separator);
      const checkoutId = member.slice(separator + 1);
      const raw = await this.redis.client.get(this.dataKey(integrationId, checkoutId));
      if (!raw) {
        // Data expired without the due entry being cleaned up. Drop the orphan.
        await this.redis.client.zrem(this.dueKey(), member);
        continue;
      }
      out.push(JSON.parse(raw) as TrackedCheckout);
    }
    return out;
  }

  // Rows older than the Redis TTL are ignored so the fallback never resurrects week old carts.
  private async dueFromPostgres(now: number, limit: number): Promise<TrackedCheckout[]> {
    const rows = await this.prisma.integrationEvent.findMany({
      where: {
        eventType: CHECKOUT_EVENT_TYPE,
        status: CHECKOUT_STATUS.TRACKED,
        receivedAt: { gte: new Date(now - CHECKOUT_TTL_SECONDS * 1000) },
        payload: { path: ['dueAtMs'], lte: now },
        integration: { deletedAt: null },
      },
      select: { payload: true, integration: { select: { organizationId: true } } },
      orderBy: { receivedAt: 'asc' },
      take: limit,
    });
    const out: TrackedCheckout[] = [];
    for (const row of rows) {
      const stored = row.payload as unknown as Partial<StoredCheckout>;
      const checkout = stored.checkout;
      // The organization always comes from the integration row, never from the stored payload.
      if (checkout?.checkoutId && checkout.integrationId) {
        out.push({ ...checkout, organizationId: row.integration.organizationId });
      }
    }
    return out;
  }
}
