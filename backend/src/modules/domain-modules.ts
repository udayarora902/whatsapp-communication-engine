import { Type } from '@nestjs/common';
import { AiAgentsWorkerModule } from './ai-agents/ai-agents-worker.module';
import { AiAgentsModule } from './ai-agents/ai-agents.module';
import { MaintenanceWorkerModule } from './maintenance/maintenance-worker.module';
import { MaintenanceModule } from './maintenance/maintenance.module';
import { PlatformAdminModule } from './platform-admin/platform-admin.module';
import { PrivacyWorkerModule } from './privacy/privacy-worker.module';
import { PrivacyModule } from './privacy/privacy.module';
import { CatalogWorkerModule } from './catalog/catalog-worker.module';
import { CatalogModule } from './catalog/catalog.module';
import { GrowthModule } from './growth/growth.module';
import { LinksWorkerModule } from './links/links-worker.module';
import { LinksModule } from './links/links.module';
import { SsoModule } from './sso/sso.module';
import { WhatsAppFlowsModule } from './whatsapp-flows/whatsapp-flows.module';
import { AnalyticsWorkerModule } from './analytics/analytics-worker.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { AutomationWorkerModule } from './automation/automation-worker.module';
import { AutomationModule } from './automation/automation.module';
import { BillingWorkerModule } from './billing/billing-worker.module';
import { BillingModule } from './billing/billing.module';
import { CampaignsWorkerModule } from './campaigns/campaigns-worker.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { ChannelsWorkerModule } from './channels/channels-worker.module';
import { ChannelsModule } from './channels/channels.module';
import { ContactsWorkerModule } from './contacts/contacts-worker.module';
import { ContactsModule } from './contacts/contacts.module';
import { DeveloperApiWorkerModule } from './developer-api/developer-api-worker.module';
import { DeveloperApiModule } from './developer-api/developer-api.module';
import { InboxWorkerModule } from './inbox/inbox-worker.module';
import { InboxModule } from './inbox/inbox.module';
import { IntegrationsWorkerModule } from './integrations/integrations-worker.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { KnowledgeBaseWorkerModule } from './knowledge-base/knowledge-base-worker.module';
import { KnowledgeBaseModule } from './knowledge-base/knowledge-base.module';
import { MessagingWorkerModule } from './messaging/messaging-worker.module';
import { MessagingModule } from './messaging/messaging.module';
import { NotificationsWorkerModule } from './notifications/notifications-worker.module';
import { NotificationsModule } from './notifications/notifications.module';
import { SegmentsModule } from './segments/segments.module';
import { TemplatesModule } from './templates/templates.module';

// API process modules. Each owns controllers, services, DTOs and event listeners for one business domain.
export const DOMAIN_MODULES: Type[] = [
  NotificationsModule,
  ChannelsModule,
  TemplatesModule,
  ContactsModule,
  SegmentsModule,
  MessagingModule,
  InboxModule,
  CampaignsModule,
  AutomationModule,
  KnowledgeBaseModule,
  AiAgentsModule,
  IntegrationsModule,
  DeveloperApiModule,
  BillingModule,
  AnalyticsModule,
  PrivacyModule,
  MaintenanceModule,
  PlatformAdminModule,
  LinksModule,
  GrowthModule,
  CatalogModule,
  WhatsAppFlowsModule,
  SsoModule,
];

// Worker process modules. Each imports its domain module and adds BullMQ processors and cron jobs.
export const WORKER_MODULES: Type[] = [
  NotificationsWorkerModule,
  ChannelsWorkerModule,
  ContactsWorkerModule,
  MessagingWorkerModule,
  InboxWorkerModule,
  CampaignsWorkerModule,
  AutomationWorkerModule,
  KnowledgeBaseWorkerModule,
  AiAgentsWorkerModule,
  IntegrationsWorkerModule,
  DeveloperApiWorkerModule,
  BillingWorkerModule,
  AnalyticsWorkerModule,
  PrivacyWorkerModule,
  MaintenanceWorkerModule,
  LinksWorkerModule,
  CatalogWorkerModule,
];
