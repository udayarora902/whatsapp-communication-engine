import { Module } from '@nestjs/common';
import { TemplateSyncCron } from '../templates/template-sync.cron';
import { TemplatesModule } from '../templates/templates.module';
import { ChannelHealthCron } from './channel-health.cron';
import { ChannelsModule } from './channels.module';

// Worker side crons: channel health every 10 minutes and template status sync every 30 minutes,
// both behind distributed locks. The module also re-exports ChannelsModule so the messaging
// processors can resolve providers.
@Module({
  imports: [ChannelsModule, TemplatesModule],
  providers: [ChannelHealthCron, TemplateSyncCron],
  exports: [ChannelsModule],
})
export class ChannelsWorkerModule {}
