import { Module } from '@nestjs/common';
import { RetentionSettingsController } from './retention-settings.controller';
import { RetentionSettingsService } from './retention-settings.service';
import { RetentionService } from './retention.service';

// Data retention. The API process serves the per organization settings; RetentionService lives
// here too so tests and operators can trigger a run without the worker.
@Module({
  controllers: [RetentionSettingsController],
  providers: [RetentionService, RetentionSettingsService],
  exports: [RetentionService],
})
export class MaintenanceModule {}
