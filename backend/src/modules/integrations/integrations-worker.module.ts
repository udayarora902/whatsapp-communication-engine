import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { AbandonedCartCron } from './abandoned-cart.cron';
import { IntegrationHealthCron } from './integration-health.cron';
import { IntegrationsModule } from './integrations.module';
import { IntegrationEventProcessor } from './processors/integration-event.processor';

@Module({
  imports: [IntegrationsModule, NotificationsModule],
  providers: [IntegrationEventProcessor, AbandonedCartCron, IntegrationHealthCron],
  exports: [IntegrationEventProcessor, AbandonedCartCron, IntegrationHealthCron],
})
export class IntegrationsWorkerModule {}
