import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AbandonedCartTracker } from './abandoned-cart.tracker';
import { CONNECTOR_PROVIDERS } from './connectors/connector.registry';
import { IntegrationCommerceService } from './integration-commerce.service';
import { IntegrationCredentialsService } from './integration-credentials.service';
import { IntegrationEventProcessingService } from './integration-event-processing.service';
import { IntegrationEventsService } from './integration-events.service';
import { IntegrationOAuthController } from './integration-oauth.controller';
import { IntegrationOAuthService } from './integration-oauth.service';
import { IntegrationWebhooksController } from './integration-webhooks.controller';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';

@Module({
  imports: [ContactsModule, NotificationsModule],
  controllers: [IntegrationsController, IntegrationOAuthController, IntegrationWebhooksController],
  providers: [
    ...CONNECTOR_PROVIDERS,
    IntegrationCredentialsService,
    IntegrationsService,
    IntegrationEventsService,
    IntegrationOAuthService,
    IntegrationEventProcessingService,
    IntegrationCommerceService,
    AbandonedCartTracker,
  ],
  exports: [
    IntegrationsService,
    IntegrationCredentialsService,
    IntegrationEventsService,
    IntegrationEventProcessingService,
    IntegrationCommerceService,
    AbandonedCartTracker,
    ...CONNECTOR_PROVIDERS,
  ],
})
export class IntegrationsModule {}
