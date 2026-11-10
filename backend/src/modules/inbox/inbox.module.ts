import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ContactsModule } from '../contacts/contacts.module';
import { MessagingModule } from '../messaging/messaging.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ConversationAccessService } from './conversation-access.service';
import { ConversationRepliesService } from './conversation-replies.service';
import { ConversationRoutingService } from './conversation-routing.service';
import { ConversationSlaService } from './conversation-sla.service';
import { ConversationSnoozeService } from './conversation-snooze.service';
import { ConversationStatusService } from './conversation-status.service';
import { ConversationsQueryService } from './conversations-query.service';
import { ConversationsService } from './conversations.service';
import {
  ConversationLabelsController,
  ConversationNotesController,
} from './controllers/conversation-notes.controller';
import { ConversationsController } from './controllers/conversations.controller';
import { InboxSettingsController } from './controllers/inbox-settings.controller';
import { LabelsController } from './controllers/labels.controller';
import { SavedRepliesController } from './controllers/saved-replies.controller';
import { TeamsController } from './controllers/teams.controller';
import { InboxMetricsService } from './inbox-metrics.service';
import { InboxRealtimeService } from './inbox-realtime.service';
import { InboxSettingsService } from './inbox-settings.service';
import { InboxGateway } from './inbox.gateway';
import { LabelsService } from './labels.service';
import { InboxRealtimeListener } from './listeners/inbox-realtime.listener';
import { InboxRoutingListener } from './listeners/inbox-routing.listener';
import { NotesService } from './notes.service';
import { SavedRepliesService } from './saved-replies.service';
import { TeamsService } from './teams.service';

@Module({
  imports: [AuthModule, MessagingModule, ContactsModule, NotificationsModule],
  controllers: [
    ConversationsController,
    ConversationNotesController,
    ConversationLabelsController,
    TeamsController,
    LabelsController,
    SavedRepliesController,
    InboxSettingsController,
  ],
  providers: [
    ConversationAccessService,
    ConversationRoutingService,
    ConversationsService,
    ConversationStatusService,
    ConversationsQueryService,
    ConversationRepliesService,
    ConversationSlaService,
    ConversationSnoozeService,
    InboxSettingsService,
    InboxMetricsService,
    TeamsService,
    LabelsService,
    NotesService,
    SavedRepliesService,
    InboxRealtimeService,
    InboxGateway,
    InboxRoutingListener,
    InboxRealtimeListener,
  ],
  exports: [ConversationsService, ConversationsQueryService, InboxRealtimeService, TeamsService],
})
export class InboxModule {}
