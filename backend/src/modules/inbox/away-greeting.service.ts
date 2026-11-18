import { Injectable, Logger } from '@nestjs/common';
import { AgentAvailability, Contact, Conversation, MessageDirection } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { isWithinServiceWindow } from '../messaging/service-window';
import { AutomationGuardService, cooldownBucket, cooldownSeconds } from './automation-guard';
import { AutomationSenderService, InboundContext } from './automation-sender.service';
import { isWithinBusinessHours } from './business-hours';
import { InboxSettingsView } from './inbox-settings.service';

// The greeting is once per contact for good; the claim only needs to outlive concurrent handling.
const GREETING_CLAIM_SECONDS = 7 * 24 * 3600;

export type AutomationOutcome = 'sent' | 'skipped' | 'failed';

@Injectable()
export class AwayGreetingService {
  private readonly logger = new Logger(AwayGreetingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly guard: AutomationGuardService,
    private readonly sender: AutomationSenderService,
  ) {}

  // A greeting goes out on the first inbound message a contact ever sends: the conversation is
  // new, the contact has no other conversation and this is the only inbound message so far.
  async greet(
    ctx: InboundContext,
    conversation: Conversation,
    contact: Contact,
    settings: InboxSettingsView,
  ): Promise<AutomationOutcome> {
    const greeting = settings.greetingMessage;
    if (!greeting.enabled || !greeting.text.trim() || contact.optInStatus === 'OPTED_OUT') {
      return 'skipped';
    }
    const [conversations, inbound] = await Promise.all([
      this.prisma.conversation.count({
        where: { organizationId: ctx.organizationId, contactId: contact.id },
        take: 2,
      }),
      this.prisma.message.count({
        where: {
          organizationId: ctx.organizationId,
          conversationId: conversation.id,
          direction: MessageDirection.INBOUND,
        },
        take: 2,
      }),
    ]);
    if (conversations > 1 || inbound > 1) {
      return 'skipped';
    }
    const claim = this.guard.key('greeting', contact.id);
    if (!(await this.guard.claim(claim, GREETING_CLAIM_SECONDS))) {
      return 'skipped';
    }
    try {
      await this.sender.sendText(conversation, contact, greeting.text, `greeting:${contact.id}`);
      return 'sent';
    } catch (error) {
      await this.guard.release(claim);
      this.logger.warn(`Greeting for contact ${contact.id} failed: ${(error as Error).message}`);
      return 'failed';
    }
  }

  // At most one away message per conversation per cooldown. The Redis claim is the cooldown, and
  // the bucketed idempotency key keeps a replay in the same window from creating a second row.
  async away(
    ctx: InboundContext,
    conversation: Conversation,
    contact: Contact,
    settings: InboxSettingsView,
    now: Date = new Date(),
  ): Promise<AutomationOutcome> {
    const away = settings.awayMessage;
    if (!away.enabled || !away.text.trim() || !settings.businessHours) {
      return 'skipped';
    }
    if (isWithinBusinessHours(settings.businessHours, now)) {
      return 'skipped';
    }
    if (conversation.aiHandling || contact.optInStatus === 'OPTED_OUT') {
      return 'skipped';
    }
    if (!isWithinServiceWindow(conversation, now)) {
      return 'skipped';
    }
    if (away.skipWhenAgentOnline && (await this.assigneeOnline(ctx.organizationId, conversation))) {
      return 'skipped';
    }
    const claim = this.guard.key('away', conversation.id);
    if (!(await this.guard.claim(claim, cooldownSeconds(away.cooldownMinutes)))) {
      return 'skipped';
    }
    const bucket = cooldownBucket(now, away.cooldownMinutes);
    try {
      await this.sender.sendText(
        conversation,
        contact,
        away.text,
        `away:${conversation.id}:${bucket}`,
      );
      return 'sent';
    } catch (error) {
      await this.guard.release(claim);
      this.logger.warn(`Away message for ${conversation.id} failed: ${(error as Error).message}`);
      return 'failed';
    }
  }

  private async assigneeOnline(
    organizationId: string,
    conversation: Conversation,
  ): Promise<boolean> {
    if (!conversation.assigneeId) {
      return false;
    }
    const member = await this.prisma.organizationMember.findFirst({
      where: { organizationId, userId: conversation.assigneeId, status: 'ACTIVE' },
      select: { availability: true },
    });
    return member?.availability === AgentAvailability.ONLINE;
  }
}
