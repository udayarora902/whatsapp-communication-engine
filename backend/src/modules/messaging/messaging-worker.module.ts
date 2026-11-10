import { Module } from '@nestjs/common';
import { MessagingModule } from './messaging.module';
import { MediaDownloadProcessor } from './processors/media-download.processor';
import { MessageSendProcessor } from './processors/message-send.processor';
import { WebhookInboundProcessor } from './processors/webhook-inbound.processor';

@Module({
  imports: [MessagingModule],
  providers: [MessageSendProcessor, WebhookInboundProcessor, MediaDownloadProcessor],
})
export class MessagingWorkerModule {}
