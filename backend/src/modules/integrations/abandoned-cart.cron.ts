import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { AbandonedCartTracker, CHECKOUT_STATUS } from './abandoned-cart.tracker';
import { IntegrationCommerceService } from './integration-commerce.service';

@Injectable()
export class AbandonedCartCron {
  private readonly logger = new Logger(AbandonedCartCron.name);

  constructor(
    private readonly lock: DistributedLockService,
    private readonly carts: AbandonedCartTracker,
    private readonly commerce: IntegrationCommerceService,
  ) {}

  @Cron('*/5 * * * *')
  async run(): Promise<void> {
    const handle = await this.lock.acquire('integrations:abandoned-carts', 4 * 60 * 1000);
    if (!handle) {
      return;
    }
    try {
      await this.sweep();
    } finally {
      await handle.release();
    }
  }

  async sweep(now = Date.now()): Promise<number> {
    const due = await this.carts.due(now);
    let emitted = 0;
    for (const checkout of due) {
      let sent = false;
      try {
        sent = await this.commerce.emitCartAbandoned(checkout);
        if (sent) {
          emitted += 1;
        }
      } catch (error) {
        this.logger.warn(
          `Abandoned cart ${checkout.checkoutId} could not be emitted: ${(error as Error).message}`,
        );
      } finally {
        // Each checkout gets exactly one chance. Leaving failures in the set would re-emit them
        // every five minutes forever.
        await this.carts.complete(
          checkout.integrationId,
          checkout.checkoutId,
          sent ? CHECKOUT_STATUS.EMITTED : CHECKOUT_STATUS.COMPLETED,
        );
      }
    }
    return emitted;
  }
}
