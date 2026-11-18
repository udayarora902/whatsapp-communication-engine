import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ContactsModule } from '../contacts/contacts.module';
import { LinksModule } from '../links/links.module';
import { MessagingModule } from '../messaging/messaging.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SegmentsModule } from '../segments/segments.module';
import { CampaignAbConfigService } from './ab/campaign-ab-config.service';
import { CampaignAbReportService } from './ab/campaign-ab-report.service';
import { CampaignAbService } from './ab/campaign-ab.service';
import { CampaignVariantContentService } from './ab/campaign-variant-content.service';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';
import { CampaignAudienceService } from './campaign-audience.service';
import { CampaignGrowthController } from './campaign-growth.controller';
import { CampaignLifecycleService } from './campaign-lifecycle.service';
import { CampaignLinkTrackingService } from './campaign-link-tracking.service';
import { CampaignMessageService } from './campaign-message.service';
import { CampaignQuotaService } from './campaign-quota.service';
import { CampaignRefsService } from './campaign-refs.service';
import { CampaignRetargetService } from './campaign-retarget.service';
import { CampaignStatsDebouncer } from './campaign-stats-debouncer';
import { CampaignStatsQueries } from './campaign-stats.queries';
import { CampaignStatsService } from './campaign-stats.service';
import { CampaignAttributionListener } from './listeners/campaign-attribution.listener';
import { CampaignDeliveryListener } from './listeners/campaign-delivery.listener';
import { CampaignLinkListener } from './listeners/campaign-link.listener';

const SERVICES = [
  CampaignsService,
  CampaignRefsService,
  CampaignLifecycleService,
  CampaignAudienceService,
  CampaignMessageService,
  CampaignStatsService,
  CampaignStatsQueries,
  CampaignStatsDebouncer,
  CampaignQuotaService,
  CampaignAbConfigService,
  CampaignAbService,
  CampaignAbReportService,
  CampaignVariantContentService,
  CampaignLinkTrackingService,
  CampaignRetargetService,
];

@Module({
  imports: [
    MessagingModule,
    ContactsModule,
    SegmentsModule,
    BillingModule,
    NotificationsModule,
    LinksModule,
  ],
  controllers: [CampaignsController, CampaignGrowthController],
  providers: [
    ...SERVICES,
    CampaignDeliveryListener,
    CampaignAttributionListener,
    CampaignLinkListener,
  ],
  exports: SERVICES,
})
export class CampaignsModule {}
