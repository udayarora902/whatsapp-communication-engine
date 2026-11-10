import { Module } from '@nestjs/common';
import { emailSenderProvider } from './email/email-sender.provider';
import { EMAIL_SENDER } from './email/email-sender.interface';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { NotificationPreferencesService } from './preferences/notification-preferences.service';

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationPreferencesService, emailSenderProvider],
  exports: [NotificationsService, EMAIL_SENDER],
})
export class NotificationsModule {}
