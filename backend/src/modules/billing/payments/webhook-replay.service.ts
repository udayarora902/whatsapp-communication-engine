import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { PaymentProviderName } from './payment-provider.interface';

// Providers redeliver webhooks on timeouts and attackers can replay captured ones. Each event id is
// claimed by inserting a ProcessedWebhookEvent row before any side effect; the unique constraint on
// (source, externalEventId) makes the claim atomic across API replicas.
@Injectable()
export class WebhookReplayService {
  constructor(private readonly prisma: PrismaService) {}

  async claim(
    source: PaymentProviderName,
    externalEventId: string,
    organizationId?: string,
  ): Promise<boolean> {
    try {
      await this.prisma.processedWebhookEvent.create({
        data: { source, externalEventId, organizationId: organizationId ?? null },
      });
      return true;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return false;
      }
      throw error;
    }
  }

  // Called when applying the event failed so the provider retry is processed instead of skipped.
  async release(source: PaymentProviderName, externalEventId: string): Promise<void> {
    await this.prisma.processedWebhookEvent.deleteMany({ where: { source, externalEventId } });
  }
}
