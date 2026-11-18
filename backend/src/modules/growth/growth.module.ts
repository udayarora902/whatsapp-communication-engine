import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module';
import { GrowthSummaryController } from './analytics/growth-summary.controller';
import { GrowthSummaryService } from './analytics/growth-summary.service';
import { GrowthSupportService } from './common/growth-support.service';
import {
  EntryLinkRedirectController,
  EntryLinksController,
} from './entry-links/entry-links.controller';
import { EntryLinksService } from './entry-links/entry-links.service';
import { GrowthAttributionListener } from './entry-links/growth-attribution.listener';
import { WidgetOptInService } from './widgets/widget-opt-in.service';
import {
  WidgetPublicController,
  WidgetsController,
  WidgetScriptController,
} from './widgets/widgets.controller';
import { WidgetsService } from './widgets/widgets.service';

// Click to chat entry links, the embeddable website widget and growth analytics. Public routes
// (/w/:slug, /widget/v1.js and the widget public endpoints) never expose tenant identifiers.
@Module({
  imports: [ContactsModule],
  controllers: [
    EntryLinksController,
    EntryLinkRedirectController,
    WidgetPublicController,
    WidgetsController,
    WidgetScriptController,
    GrowthSummaryController,
  ],
  providers: [
    GrowthSupportService,
    EntryLinksService,
    WidgetsService,
    WidgetOptInService,
    GrowthSummaryService,
    GrowthAttributionListener,
  ],
  exports: [EntryLinksService, WidgetsService],
})
export class GrowthModule {}
