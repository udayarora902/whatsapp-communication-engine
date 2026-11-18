import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ContactsModule } from '../contacts/contacts.module';
import { MessagingModule } from '../messaging/messaging.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AutoRepliesService } from './auto-replies.service';
import { AutoReplyActionsService } from './auto-reply-actions.service';
import { AutoReplyRunnerService } from './auto-reply-runner.service';
import { AutomationGuardService } from './automation-guard';
import { AutomationSenderService } from './automation-sender.service';
import { AwayGreetingService } from './away-greeting.service';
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
import { AutoRepliesController } from './controllers/auto-replies.controller';
import { ConversationsController } from './controllers/conversations.controller';
import { CsatController } from './controllers/csat.controller';
import { InboxSettingsController } from './controllers/inbox-settings.controller';
import { LabelsController } from './controllers/labels.controller';
import { SavedRepliesController } from './controllers/saved-replies.controller';
import { TeamsController } from './controllers/teams.controller';
import { CsatReplyService } from './csat-reply.service';
import { CsatReportsService } from './csat-reports.service';
import { CsatSurveyService } from './csat-survey.service';
import { InboxMetricsService } from './inbox-metrics.service';
import { InboxRealtimeService } from './inbox-realtime.service';
import { InboxSettingsService } from './inbox-settings.service';
import { InboxGateway } from './inbox.gateway';
import { LabelsService } from './labels.service';
import { InboxAutomationListener } from './listeners/inbox-automation.listener';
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
    AutoRepliesController,
    CsatController,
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
    AutomationGuardService,
    AutomationSenderService,
    AutoRepliesService,
    AutoReplyActionsService,
    AutoReplyRunnerService,
    AwayGreetingService,
    CsatSurveyService,
    CsatReplyService,
    CsatReportsService,
    InboxAutomationListener,
  ],
  exports: [
    ConversationsService,
    ConversationsQueryService,
    InboxRealtimeService,
    TeamsService,
    CsatSurveyService,
  ],
})
export class InboxModule {}
