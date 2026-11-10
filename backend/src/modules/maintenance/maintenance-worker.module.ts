import { Module } from '@nestjs/common';
import { MaintenanceModule } from './maintenance.module';
import { RetentionCron } from './retention.cron';

@Module({
  imports: [MaintenanceModule],
  providers: [RetentionCron],
})
export class MaintenanceWorkerModule {}
