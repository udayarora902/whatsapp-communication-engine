import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainEvent, EVENTS } from '../../../common/events/event-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { AutoReplyRunnerService } from '../auto-reply-runner.service';
import { inboundContextFrom } from '../automation-sender.service';
import { AwayGreetingService } from '../away-greeting.service';
import { CsatReplyService } from '../csat-reply.service';
import { CsatSurveyService, ResolvedPayload } from '../csat-survey.service';
import { InboxSettingsService } from '../inbox-settings.service';

type Payload = Record<string, unknown>;

// Inbox automations driven by domain events. InboxModule is loaded in both the API and the worker,
// so each automation claims its work in Redis (or relies on BullMQ job ids) before acting.
@Injectable()
export class InboxAutomationListener {
  private readonly logger = new Logger(InboxAutomationListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: InboxSettingsService,
    private readonly csatReplies: CsatReplyService,
    private readonly csatSurveys: CsatSurveyService,
    private readonly awayGreeting: AwayGreetingService,
    private readonly autoReplies: AutoReplyRunnerService,
  ) {}

  @OnEvent(EVENTS.MESSAGE_RECEIVED)
  async onMessageReceived(event: DomainEvent<Payload>): Promise<void> {
    try {
      await this.handleInbound(event);
    } catch (error) {
      this.logger.error(`Inbox automation failed: ${(error as Error).message}`);
    }
  }

  @OnEvent(EVENTS.CONVERSATION_RESOLVED)
  async onConversationResolved(event: DomainEvent<ResolvedPayload>): Promise<void> {
    try {
      await this.csatSurveys.scheduleOnResolve(event.organizationId, event.payload);
    } catch (error) {
      this.logger.error(`CSAT scheduling failed: ${(error as Error).message}`);
    }
  }

  async handleInbound(event: DomainEvent<Payload>): Promise<void> {
    const ctx = inboundContextFrom(event.organizationId, event.payload, event.occurredAt);
    if (!ctx) {
      return;
    }
    // Survey answers are consumed first so they never trigger greetings or keyword replies.
    if (await this.csatReplies.handleInbound(ctx)) {
      return;
    }
    const [conversation, contact] = await Promise.all([
      this.prisma.conversation.findFirst({
        where: { id: ctx.conversationId, organizationId: ctx.organizationId },
      }),
      this.prisma.contact.findFirst({
        where: { id: ctx.contactId, organizationId: ctx.organizationId, deletedAt: null },
      }),
    ]);
    if (!conversation || !contact) {
      return;
    }
    const settings = await this.settings.get(ctx.organizationId);
    await this.awayGreeting.greet(ctx, conversation, contact, settings);
    await this.awayGreeting.away(ctx, conversation, contact, settings);
    await this.autoReplies.handle(ctx, conversation, contact, settings);
  }
}
