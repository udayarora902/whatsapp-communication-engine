import { Module } from '@nestjs/common';
import { SegmentsModule } from '../segments/segments.module';
import { AutomationModule } from './automation.module';
import { AutomationStepProcessor } from './processors/automation-step.processor';
import { ReconciliationCron } from './reconciliation.cron';
import { ScheduledTriggerCron } from './triggers/scheduled-trigger.cron';

@Module({
  imports: [AutomationModule, SegmentsModule],
  providers: [AutomationStepProcessor, ScheduledTriggerCron, ReconciliationCron],
})
export class AutomationWorkerModule {}
