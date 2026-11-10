import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ContactsModule } from '../contacts/contacts.module';
import { MessagingModule } from '../messaging/messaging.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SegmentsModule } from '../segments/segments.module';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import { CampaignAudienceService } from './campaign-audience.service';
import { CampaignLifecycleService } from './campaign-lifecycle.service';
import { CampaignMessageService } from './campaign-message.service';
import { CampaignQuotaService } from './campaign-quota.service';
import { CampaignStatsService } from './campaign-stats.service';
import { CampaignAttributionListener } from './listeners/campaign-attribution.listener';
import { CampaignDeliveryListener } from './listeners/campaign-delivery.listener';

@Module({
  imports: [MessagingModule, ContactsModule, SegmentsModule, BillingModule, NotificationsModule],
  controllers: [CampaignsController],
  providers: [
    CampaignsService,
    CampaignLifecycleService,
    CampaignAudienceService,
    CampaignMessageService,
    CampaignStatsService,
    CampaignQuotaService,
    CampaignDeliveryListener,
    CampaignAttributionListener,
  ],
  exports: [
    CampaignsService,
    CampaignLifecycleService,
    CampaignAudienceService,
    CampaignMessageService,
    CampaignStatsService,
    CampaignQuotaService,
  ],
})
export class CampaignsModule {}
