import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { BillingModule } from '../billing/billing.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ApiRequestLogInterceptor } from './api-request-log.interceptor';
import { ApiUsageCounter } from './api-usage.counter';
import { DeveloperDocsController } from './developer-docs.controller';
import { WebhookDeliveriesService } from './webhook-deliveries.service';
import { WebhookDispatchListener } from './webhook-dispatch.listener';
import { WebhookSubscriptionsController } from './webhook-subscriptions.controller';
import { WebhookSubscriptionsService } from './webhook-subscriptions.service';

@Module({
  imports: [BillingModule, NotificationsModule],
  controllers: [WebhookSubscriptionsController, DeveloperDocsController],
  providers: [
    WebhookSubscriptionsService,
    WebhookDeliveriesService,
    WebhookDispatchListener,
    ApiUsageCounter,
    { provide: APP_INTERCEPTOR, useClass: ApiRequestLogInterceptor },
  ],
  exports: [WebhookSubscriptionsService, WebhookDeliveriesService, ApiUsageCounter],
})
export class DeveloperApiModule {}
