import { Injectable, Logger } from '@nestjs/common';
import { ActorType, AutoReplyRule, Contact, Conversation, MessageDirection } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AutoRepliesService, readActions, readResponse } from './auto-replies.service';
import { AutoReplyActionsService } from './auto-reply-actions.service';
import { findMatchingRules } from './auto-reply-matcher';
import { AutomationGuardService, cooldownSeconds } from './automation-guard';
import { AutomationSenderService, InboundContext } from './automation-sender.service';
import { AutomationOutcome } from './away-greeting.service';
import { isWithinBusinessHours } from './business-hours';
import { InboxSettingsView } from './inbox-settings.service';

const MESSAGE_CLAIM_SECONDS = 24 * 3600;

export interface AutoReplyResult {
  outcome: AutomationOutcome;
  ruleId?: string;
  reason?: string;
}

@Injectable()
export class AutoReplyRunnerService {
  private readonly logger = new Logger(AutoReplyRunnerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: AutoRepliesService,
    private readonly actions: AutoReplyActionsService,
    private readonly guard: AutomationGuardService,
    private readonly sender: AutomationSenderService,
  ) {}

  async handle(
    ctx: InboundContext,
    conversation: Conversation,
    contact: Contact,
    settings: InboxSettingsView,
    now: Date = new Date(),
  ): Promise<AutoReplyResult> {
    if (conversation.aiHandling) {
      return { outcome: 'skipped', reason: 'ai_handling' };
    }
    if (contact.optInStatus === 'OPTED_OUT') {
      return { outcome: 'skipped', reason: 'opted_out' };
    }
    if (await this.humanRecentlyActive(ctx, settings.autoReplySkipIfHumanActiveMinutes, now)) {
      return { outcome: 'skipped', reason: 'human_active' };
    }
    const open = isWithinBusinessHours(settings.businessHours, now);
    const candidates = findMatchingRules(await this.rules.activeRules(ctx.organizationId), {
      channelId: ctx.channelId ?? conversation.channelId,
      text: ctx.text,
      replyId: ctx.reply?.id,
      replyTitle: ctx.reply?.title,
    }).filter((rule) => !(rule.onlyOutsideBusinessHours && open));
    const [rule] = candidates;
    if (!rule) {
      return { outcome: 'skipped', reason: 'no_match' };
    }
    // One auto reply per inbound message, however many processes handle the event.
    if (!(await this.guard.claim(this.guard.key('reply', ctx.messageId), MESSAGE_CLAIM_SECONDS))) {
      return { outcome: 'skipped', reason: 'already_handled', ruleId: rule.id };
    }
    // The first matching rule wins even when it is cooling down, so a lower priority catch all
    // does not answer in its place.
    const cooldownKey = this.guard.key('rule', rule.id, conversation.id);
    if (
      rule.cooldownMinutes > 0 &&
      !(await this.guard.claim(cooldownKey, cooldownSeconds(rule.cooldownMinutes)))
    ) {
      return { outcome: 'skipped', reason: 'cooldown', ruleId: rule.id };
    }
    const outcome = await this.send(rule, conversation, contact, ctx, cooldownKey);
    await this.prisma.autoReplyRule.updateMany({
      where: { id: rule.id, organizationId: ctx.organizationId },
      data: { matchCount: { increment: 1 } },
    });
    await this.actions.apply(
      ctx.organizationId,
      conversation.id,
      contact.id,
      rule.id,
      readActions(rule),
    );
    return { outcome, ruleId: rule.id };
  }

  private async send(
    rule: AutoReplyRule,
    conversation: Conversation,
    contact: Contact,
    ctx: InboundContext,
    cooldownKey: string,
  ): Promise<AutomationOutcome> {
    try {
      await this.sender.sendResponse(
        conversation,
        contact,
        readResponse(rule),
        `autoreply:${rule.id}:${ctx.messageId}`,
      );
      return 'sent';
    } catch (error) {
      await this.guard.release(cooldownKey);
      this.logger.warn(`Auto reply ${rule.id} send failed: ${(error as Error).message}`);
      return 'failed';
    }
  }

  private async humanRecentlyActive(
    ctx: InboundContext,
    minutes: number,
    now: Date,
  ): Promise<boolean> {
    if (minutes <= 0) {
      return false;
    }
    const recent = await this.prisma.message.findFirst({
      where: {
        organizationId: ctx.organizationId,
        conversationId: ctx.conversationId,
        direction: MessageDirection.OUTBOUND,
        senderType: ActorType.USER,
        createdAt: { gte: new Date(now.getTime() - minutes * 60_000) },
      },
      select: { id: true },
    });
    return recent !== null;
  }
}
