import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { AnalyticsModule } from './analytics.module';
import { ScheduledReportsCron } from './scheduled-reports.cron';

@Module({
  imports: [AnalyticsModule, NotificationsModule],
  providers: [ScheduledReportsCron],
})
export class AnalyticsWorkerModule {}
