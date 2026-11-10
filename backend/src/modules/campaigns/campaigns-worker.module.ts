import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { MessagingModule } from '../messaging/messaging.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CampaignsModule } from './campaigns.module';
import { CampaignSchedulerCron } from './campaign-scheduler.cron';
import { CampaignBatchProcessor } from './processors/campaign-batch.processor';
import { CampaignOrchestrationProcessor } from './processors/campaign-orchestration.processor';

@Module({
  imports: [CampaignsModule, MessagingModule, BillingModule, NotificationsModule],
  providers: [CampaignOrchestrationProcessor, CampaignBatchProcessor, CampaignSchedulerCron],
  exports: [CampaignOrchestrationProcessor, CampaignBatchProcessor, CampaignSchedulerCron],
})
export class CampaignsWorkerModule {}
