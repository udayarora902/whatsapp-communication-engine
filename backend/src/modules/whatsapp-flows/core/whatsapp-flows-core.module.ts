import { Module } from '@nestjs/common';
import { ContactsModule } from '../../contacts/contacts.module';
import { FlowLinkService } from './flow-link.service';
import { FlowResponseRecorder } from './flow-response.recorder';

// Controller free part of the flows domain. Messaging imports it so sending flow messages and
// recording nfm_reply responses work in both the API and the worker process.
@Module({
  imports: [ContactsModule],
  providers: [FlowLinkService, FlowResponseRecorder],
  exports: [FlowLinkService, FlowResponseRecorder],
})
export class WhatsAppFlowsCoreModule {}
