import { Module } from '@nestjs/common';
import { InboxModule } from './inbox.module';

// Inbound messages and delivery statuses are processed in the worker, so the inbox routing,
// SLA and realtime listeners must also run there. Crons take distributed locks, so running them
// in both processes is safe.
@Module({ imports: [InboxModule] })
export class InboxWorkerModule {}
