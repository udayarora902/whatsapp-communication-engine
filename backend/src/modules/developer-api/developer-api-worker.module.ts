import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ApiUsageFlushCron } from './api-usage-flush.cron';
import { DeveloperApiModule } from './developer-api.module';
import { WebhookOutboundProcessor } from './processors/webhook-outbound.processor';

@Module({
  imports: [DeveloperApiModule, BillingModule, NotificationsModule],
  providers: [WebhookOutboundProcessor, ApiUsageFlushCron],
  exports: [WebhookOutboundProcessor, ApiUsageFlushCron],
})
export class DeveloperApiWorkerModule {}
