import { Module } from '@nestjs/common';
import { AiAgentsModule } from '../ai-agents/ai-agents.module';
import { BillingModule } from '../billing/billing.module';
import { ContactsModule } from '../contacts/contacts.module';
import { InboxModule } from '../inbox/inbox.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { LinksModule } from '../links/links.module';
import { MessagingModule } from '../messaging/messaging.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { SegmentsModule } from '../segments/segments.module';
import { ContextBuilder } from './engine/context-builder';
import { ConversationResolver } from './engine/conversation-resolver';
import { ExecutionEngineService } from './engine/execution-engine.service';
import { ExecutionRepository } from './engine/execution-repository';
import { HandlerRegistry, NODE_HANDLERS } from './engine/handlers/handler-registry';
import { StepFailureService } from './engine/step-failure.service';
import { StepQueueService } from './engine/step-queue.service';
import { ExecutionsController } from './executions.controller';
import { ExecutionsService } from './executions.service';
import { ExecutionStarterService } from './triggers/execution-starter.service';
import { OrderCancellationService } from './triggers/order-cancellation.service';
import { TriggerDispatchListener } from './triggers/trigger-dispatch.listener';
import { TriggerDispatchService } from './triggers/trigger-dispatch.service';
import { WebhookTriggerController } from './triggers/webhook-trigger.controller';
import { WorkflowTemplatesController } from './templates/workflow-templates.controller';
import { WorkflowTemplatesService } from './templates/workflow-templates.service';
import { WorkflowCacheService } from './workflow-cache.service';
import { WorkflowVersionsService } from './workflow-versions.service';
import { WorkflowsController } from './workflows.controller';
import { WorkflowsService } from './workflows.service';

// API process module. Event listeners live here because domain events are emitted in the API
// process; they only create execution rows and enqueue jobs that the worker module consumes.
@Module({
  imports: [
    MessagingModule,
    ContactsModule,
    SegmentsModule,
    InboxModule,
    AiAgentsModule,
    NotificationsModule,
    BillingModule,
    IntegrationsModule,
    LinksModule,
  ],
  // Controllers with literal sub paths (templates, executions) are registered before
  // WorkflowsController so GET /automations/executions is not parsed as a workflow id.
  controllers: [
    WorkflowTemplatesController,
    ExecutionsController,
    WorkflowsController,
    WebhookTriggerController,
  ],
  providers: [
    WorkflowsService,
    WorkflowTemplatesService,
    WorkflowVersionsService,
    ExecutionsService,
    WorkflowCacheService,
    ExecutionStarterService,
    TriggerDispatchService,
    TriggerDispatchListener,
    OrderCancellationService,
    StepQueueService,
    ExecutionRepository,
    ContextBuilder,
    ConversationResolver,
    ...NODE_HANDLERS,
    HandlerRegistry,
    StepFailureService,
    ExecutionEngineService,
  ],
  exports: [
    ExecutionEngineService,
    ExecutionStarterService,
    StepQueueService,
    ExecutionRepository,
    WorkflowsService,
  ],
})
export class AutomationModule {}
