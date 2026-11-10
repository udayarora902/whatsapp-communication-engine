import { Module } from '@nestjs/common';
import { NotificationsModule } from './notifications.module';
import { NotificationEmailProcessor } from './processors/notification-email.processor';

@Module({
  imports: [NotificationsModule],
  providers: [NotificationEmailProcessor],
})
export class NotificationsWorkerModule {}
