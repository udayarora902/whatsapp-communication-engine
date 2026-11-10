import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { BillingCron } from './billing.cron';
import { BillingModule } from './billing.module';

@Module({
  imports: [BillingModule, NotificationsModule],
  providers: [BillingCron],
})
export class BillingWorkerModule {}
