import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { MessagingModule } from '../messaging/messaging.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CampaignAbReconciler } from './ab/campaign-ab-reconciler';
import { CampaignsModule } from './campaigns.module';
import { CampaignSchedulerCron } from './campaign-scheduler.cron';
import { CampaignAbProcessor } from './processors/campaign-ab.processor';
import { CampaignBatchProcessor } from './processors/campaign-batch.processor';
import { CampaignOrchestrationProcessor } from './processors/campaign-orchestration.processor';

@Module({
  imports: [CampaignsModule, MessagingModule, BillingModule, NotificationsModule],
  providers: [
    CampaignOrchestrationProcessor,
    CampaignBatchProcessor,
    CampaignAbProcessor,
    CampaignAbReconciler,
    CampaignSchedulerCron,
  ],
  exports: [
    CampaignOrchestrationProcessor,
    CampaignBatchProcessor,
    CampaignAbProcessor,
    CampaignSchedulerCron,
  ],
})
export class CampaignsWorkerModule {}
