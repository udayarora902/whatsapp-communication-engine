import { Module } from '@nestjs/common';
import { ChannelsModule } from '../channels/channels.module';
import { WhatsAppFlowsCoreModule } from './core/whatsapp-flows-core.module';
import { FlowResponsesService } from './flow-responses.service';
import { WhatsAppFlowsMetaService } from './whatsapp-flows-meta.service';
import { WhatsAppFlowsController } from './whatsapp-flows.controller';
import { WhatsAppFlowsService } from './whatsapp-flows.service';

// WhatsApp Flows: drafts, Meta sync and publishing, previews and collected responses. Sending flow
// messages goes through POST /v1/messages with type FLOW; inbound responses are recorded by the
// core module from the messaging pipeline.
@Module({
  imports: [ChannelsModule, WhatsAppFlowsCoreModule],
  controllers: [WhatsAppFlowsController],
  providers: [WhatsAppFlowsService, WhatsAppFlowsMetaService, FlowResponsesService],
  exports: [WhatsAppFlowsService, WhatsAppFlowsCoreModule],
})
export class WhatsAppFlowsModule {}
