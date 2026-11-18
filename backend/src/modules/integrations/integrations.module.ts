import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AbandonedCartTracker } from './abandoned-cart.tracker';
import { CommerceActionsService } from './commerce-actions.service';
import { CommerceEventPublisher } from './commerce-event-publisher.service';
import { CONNECTOR_PROVIDERS } from './connectors/connector.registry';
import { RazorpayPaymentLinksApi } from './connectors/razorpay/razorpay-payment-links.api';
import { ShopifyAdminApi } from './connectors/shopify/shopify-admin.api';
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
    ShopifyAdminApi,
    RazorpayPaymentLinksApi,
    CommerceActionsService,
    CommerceEventPublisher,
  ],
  exports: [
    CommerceActionsService,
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
