import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Integration, IntegrationStatus } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ConnectorConfig } from './connectors/connector.interface';
import { ConnectorRegistry } from './connectors/connector.registry';
import { IntegrationCredentialsService } from './integration-credentials.service';
import { IntegrationsService } from './integrations.service';

const BATCH_SIZE = 50;

@Injectable()
export class IntegrationHealthCron {
  private readonly logger = new Logger(IntegrationHealthCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly lock: DistributedLockService,
    private readonly registry: ConnectorRegistry,
    private readonly credentials: IntegrationCredentialsService,
    private readonly integrations: IntegrationsService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('*/15 * * * *')
  async run(): Promise<void> {
    const handle = await this.lock.acquire('integrations:health', 14 * 60 * 1000);
    if (!handle) {
      return;
    }
    try {
      await this.checkAll();
    } finally {
      await handle.release();
    }
  }

  async checkAll(): Promise<{ checked: number; failed: number }> {
    let cursor: string | undefined;
    let checked = 0;
    let failed = 0;
    for (;;) {
      const batch: Integration[] = await this.prisma.integration.findMany({
        where: { status: IntegrationStatus.CONNECTED, deletedAt: null },
        orderBy: { id: 'asc' },
        take: BATCH_SIZE,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      for (const integration of batch) {
        checked += 1;
        if (!(await this.checkOne(integration))) {
          failed += 1;
        }
      }
      if (batch.length < BATCH_SIZE) {
        return { checked, failed };
      }
      cursor = batch[batch.length - 1].id;
    }
  }

  async checkOne(integration: Integration): Promise<boolean> {
    const connector = this.registry.get(integration.provider);
    let healthy = false;
    let details: Record<string, unknown> | undefined;
    let error: string | undefined;
    try {
      const result = await connector.healthCheck(
        this.credentials.forConnector(integration, connector),
        integration.config as ConnectorConfig,
      );
      healthy = result.healthy;
      details = result.details;
      error = result.error;
    } catch (caught) {
      error = (caught as Error).message;
    }
    await this.prisma.integration.updateMany({
      where: { id: integration.id, organizationId: integration.organizationId },
      data: {
        status: healthy ? IntegrationStatus.CONNECTED : IntegrationStatus.ERROR,
        lastHealthAt: new Date(),
        healthDetails: this.integrations.healthJson(healthy, details, error),
      },
    });
    if (!healthy) {
      this.logger.warn(
        `Integration ${integration.id} (${integration.provider}) failed its health check`,
      );
      await this.notifications.notify({
        organizationId: integration.organizationId,
        type: 'integration.health_failed',
        title: `${integration.name} needs attention`,
        body: `The ${integration.provider.toLowerCase()} integration failed its health check and was moved to the error state.`,
        data: { integrationId: integration.id, provider: integration.provider, error },
      });
    }
    return healthy;
  }
}
