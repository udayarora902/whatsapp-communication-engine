import { Module } from '@nestjs/common';
import { InboxModule } from './inbox.module';
import { InboxAutomationProcessor } from './processors/inbox-automation.processor';

// Inbound messages and delivery statuses are processed in the worker, so the inbox routing,
// SLA, realtime and automation listeners must also run there. Crons take distributed locks, so
// running them in both processes is safe. CSAT survey jobs are processed only here.
@Module({ imports: [InboxModule], providers: [InboxAutomationProcessor] })
export class InboxWorkerModule {}
