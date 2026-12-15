import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ChannelsModule } from '../channels/channels.module';
import { ContactsModule } from '../contacts/contacts.module';
import { TemplatesModule } from '../templates/templates.module';
import { WhatsAppFlowsCoreModule } from '../whatsapp-flows/core/whatsapp-flows-core.module';
import { AdAttributionService } from './ad-attribution.service';
import { AdReferralService } from './ad-referral.service';
import { AdReferralsController } from './ad-referrals.controller';
import { ChannelRateLimiterService } from './channel-rate-limiter.service';
import { ConversationsCoreService } from './conversations-core.service';
import { InboundMessageHandler } from './inbound-message.handler';
import { AdConversionListener } from './listeners/ad-conversion.listener';
import { MediaDownloadHandler } from './media-download.handler';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { MessagesQueryService } from './messages-query.service';
import { MessagesController } from './messages.controller';
import { MessagingService } from './messaging.service';
import { OutboundPayloadBuilder } from './outbound-payload.builder';
import { MockStatusSimulator } from './mock-status-simulator.service';
import { OutboundSendHandler } from './outbound-send.handler';
import { RichContentResolver } from './rich-content.resolver';
import { StatusUpdateHandler } from './status-update.handler';
import { TemplateSendPreparer } from './template-send.preparer';
import { WebhookDispatchService } from './webhook-dispatch.service';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [
    ChannelsModule,
    TemplatesModule,
    ContactsModule,
    BillingModule,
    WhatsAppFlowsCoreModule,
  ],
  // The ad referral controller is registered first so its literal path wins over messages/:id.
  controllers: [AdReferralsController, MessagesController, MediaController, WebhooksController],
  providers: [
    MessagingService,
    ConversationsCoreService,
    MessagesQueryService,
    MediaService,
    MediaDownloadHandler,
    ChannelRateLimiterService,
    OutboundPayloadBuilder,
    OutboundSendHandler,
    MockStatusSimulator,
    InboundMessageHandler,
    StatusUpdateHandler,
    WebhookDispatchService,
    RichContentResolver,
    TemplateSendPreparer,
    AdReferralService,
    AdAttributionService,
    AdConversionListener,
  ],
  exports: [
    MessagingService,
    ConversationsCoreService,
    MediaService,
    MediaDownloadHandler,
    OutboundSendHandler,
    WebhookDispatchService,
    ChannelsModule,
    TemplatesModule,
  ],
})
export class MessagingModule {}
