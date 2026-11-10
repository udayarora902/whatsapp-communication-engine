import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ContactsModule } from '../contacts/contacts.module';
import { InboxModule } from '../inbox/inbox.module';
import { KnowledgeBaseModule } from '../knowledge-base/knowledge-base.module';
import { MessagingModule } from '../messaging/messaging.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AiAgentRunnerService } from './ai-agent-runner.service';
import { AiAgentRunsService } from './ai-agent-runs.service';
import { AiRunFeedbackService } from './ai-run-feedback.service';
import { AiAgentToolsService } from './ai-agent-tools.service';
import { AiAgentsController } from './ai-agents.controller';
import { AiAgentsService } from './ai-agents.service';
import { AiConversationListener } from './listeners/ai-conversation.listener';
import { AiMessageListener } from './listeners/ai-message.listener';
import { LlmModule } from './llm/llm.module';
import { AgentPipelineService } from './runner/agent-pipeline.service';
import { AiBudgetService } from './runner/ai-budget.service';
import { AiConversationRunService } from './runner/ai-conversation-run.service';
import { AiUsageRecorder } from './runner/ai-usage.recorder';
import { ConversationRateLimiter } from './runner/conversation-rate-limiter';
import { PlaygroundService } from './runner/playground.service';
import { RunPreflightService } from './runner/run-preflight.service';
import {
  AddTagHandler,
  GetContactHandler,
  UpdateContactAttributeHandler,
} from './tools/handlers/contact.handlers';
import { EscalateToHumanHandler } from './tools/handlers/escalate.handler';
import {
  CheckInventoryHandler,
  FetchOrderHandler,
  FetchShippingStatusHandler,
  HttpRequestHandler,
  HttpToolGateway,
} from './tools/handlers/http-tools.handler';
import { SearchKnowledgeHandler } from './tools/handlers/search-knowledge.handler';
import { CreateTicketHandler } from './tools/handlers/ticket.handler';
import { ToolExecutorService } from './tools/tool-executor.service';

@Module({
  imports: [
    LlmModule,
    MessagingModule,
    ContactsModule,
    InboxModule,
    BillingModule,
    NotificationsModule,
    KnowledgeBaseModule,
  ],
  controllers: [AiAgentsController],
  providers: [
    AiAgentRunnerService,
    AiAgentsService,
    AiAgentToolsService,
    AiAgentRunsService,
    AgentPipelineService,
    AiConversationRunService,
    PlaygroundService,
    AiBudgetService,
    AiUsageRecorder,
    ConversationRateLimiter,
    RunPreflightService,
    AiRunFeedbackService,
    ToolExecutorService,
    HttpToolGateway,
    SearchKnowledgeHandler,
    GetContactHandler,
    UpdateContactAttributeHandler,
    AddTagHandler,
    FetchOrderHandler,
    CheckInventoryHandler,
    FetchShippingStatusHandler,
    HttpRequestHandler,
    CreateTicketHandler,
    EscalateToHumanHandler,
    AiMessageListener,
    AiConversationListener,
  ],
  exports: [AiAgentRunnerService, AiAgentsService, AiConversationRunService],
})
export class AiAgentsModule {}
