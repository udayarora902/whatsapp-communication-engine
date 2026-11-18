import { Injectable, Logger } from '@nestjs/common';
import { ConversationStatus, CsatResponse, CsatStatus, MessageDirection } from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { extractInboundReply } from '../messaging/inbound-reply';
import { AutomationSenderService, InboundContext } from './automation-sender.service';
import {
  CSAT_COMMENT_WINDOW_MS,
  CSAT_THANK_YOU,
  CsatReply,
  isCsatReplyId,
  parseCsatReplyId,
} from './csat';
import { CSAT_EVENTS } from './csat-survey.service';
import { InboxSettingsService } from './inbox-settings.service';
import { asRecord } from './inbox.types';

const MAX_COMMENT_LENGTH = 2000;
const RESTORE_SCAN_LIMIT = 50;

// Handles customer answers to CSAT surveys. Returns true when the inbound message was consumed by
// the survey, in which case greeting, away and keyword automations do not run for it.
//
// Inbound messages reopen resolved conversations in messaging's ConversationsCoreService, which
// runs before MESSAGE_RECEIVED is published. Survey answers should not reopen a conversation, so
// after storing the answer the conversation is put back to RESOLVED when nothing but survey
// traffic arrived since the survey went out.
@Injectable()
export class CsatReplyService {
  private readonly logger = new Logger(CsatReplyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: InboxSettingsService,
    private readonly sender: AutomationSenderService,
    private readonly events: DomainEventPublisher,
  ) {}

  async handleInbound(ctx: InboundContext, now: Date = new Date()): Promise<boolean> {
    const parsed = parseCsatReplyId(ctx.reply?.id);
    if (parsed) {
      await this.handleRating(ctx, parsed, now);
      return true;
    }
    if (ctx.reply || !ctx.text?.trim()) {
      return false;
    }
    return this.handleComment(ctx, ctx.text.trim(), now);
  }

  private async handleRating(ctx: InboundContext, reply: CsatReply, now: Date): Promise<void> {
    const response = await this.prisma.csatResponse.findFirst({
      where: { id: reply.responseId, organizationId: ctx.organizationId, contactId: ctx.contactId },
    });
    if (!response) {
      return;
    }
    if (response.status === CsatStatus.SENT && response.expiresAt > now) {
      const { csat } = await this.settings.get(ctx.organizationId);
      const status = csat.commentPrompt ? CsatStatus.AWAITING_COMMENT : CsatStatus.COMPLETED;
      // The status guard means only one process records the rating and sends the follow up.
      const result = await this.prisma.csatResponse.updateMany({
        where: { id: response.id, organizationId: ctx.organizationId, status: CsatStatus.SENT },
        data: { rating: reply.rating, respondedAt: now, status },
      });
      if (result.count === 1) {
        this.events.publish(CSAT_EVENTS.RATED, ctx.organizationId, {
          csatResponseId: response.id,
          conversationId: response.conversationId,
          contactId: response.contactId,
          assigneeId: response.assigneeId,
          teamId: response.teamId,
          rating: reply.rating,
        });
        const text = csat.commentPrompt ?? CSAT_THANK_YOU;
        const key = csat.commentPrompt
          ? `csat-comment:${response.id}`
          : `csat-thanks:${response.id}`;
        await this.followUp(ctx, response, text, key);
      }
    }
    await this.restoreResolved(ctx, response, now);
  }

  private async handleComment(ctx: InboundContext, text: string, now: Date): Promise<boolean> {
    const response = await this.prisma.csatResponse.findFirst({
      where: {
        organizationId: ctx.organizationId,
        contactId: ctx.contactId,
        status: CsatStatus.AWAITING_COMMENT,
        respondedAt: { gte: new Date(now.getTime() - CSAT_COMMENT_WINDOW_MS) },
      },
      orderBy: { respondedAt: 'desc' },
    });
    if (!response) {
      return false;
    }
    const result = await this.prisma.csatResponse.updateMany({
      where: {
        id: response.id,
        organizationId: ctx.organizationId,
        status: CsatStatus.AWAITING_COMMENT,
      },
      data: { comment: text.slice(0, MAX_COMMENT_LENGTH), status: CsatStatus.COMPLETED },
    });
    if (result.count === 1) {
      await this.followUp(ctx, response, CSAT_THANK_YOU, `csat-thanks:${response.id}`);
    }
    await this.restoreResolved(ctx, response, now);
    return true;
  }

  private async followUp(
    ctx: InboundContext,
    response: CsatResponse,
    text: string,
    idempotencyKey: string,
  ): Promise<void> {
    const [conversation, contact] = await Promise.all([
      this.prisma.conversation.findFirst({
        where: { id: ctx.conversationId, organizationId: ctx.organizationId },
      }),
      this.prisma.contact.findFirst({
        where: { id: response.contactId, organizationId: ctx.organizationId },
      }),
    ]);
    if (!conversation || !contact) {
      return;
    }
    try {
      await this.sender.sendText(conversation, contact, text, idempotencyKey);
    } catch (error) {
      this.logger.warn(`CSAT follow up for ${response.id} failed: ${(error as Error).message}`);
    }
  }

  // The conversation the answer landed in is usually the surveyed one reopened, but it can be a
  // fresh conversation when the reopen window had passed; both are put back to RESOLVED.
  private async restoreResolved(
    ctx: InboundContext,
    response: CsatResponse,
    now: Date,
  ): Promise<void> {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: ctx.conversationId, organizationId: ctx.organizationId },
    });
    if (!conversation || conversation.status !== ConversationStatus.OPEN) {
      return;
    }
    const inbound = await this.prisma.message.findMany({
      where: {
        organizationId: ctx.organizationId,
        conversationId: conversation.id,
        direction: MessageDirection.INBOUND,
        createdAt: { gte: response.sentAt },
        id: { not: ctx.messageId },
      },
      select: { payload: true },
      take: RESTORE_SCAN_LIMIT,
    });
    const onlySurveyTraffic = inbound.every((m) => {
      const reply = extractInboundReply(asRecord(asRecord(m.payload).interactive));
      return isCsatReplyId(reply?.id);
    });
    if (!onlySurveyTraffic) {
      return;
    }
    const result = await this.prisma.conversation.updateMany({
      where: {
        id: conversation.id,
        organizationId: ctx.organizationId,
        status: ConversationStatus.OPEN,
        version: conversation.version,
      },
      data: {
        status: ConversationStatus.RESOLVED,
        resolvedAt: now,
        unreadCount: 0,
        version: { increment: 1 },
      },
    });
    if (result.count === 1) {
      this.events.publish(EVENTS.CONVERSATION_UPDATED, ctx.organizationId, {
        conversationId: conversation.id,
        changes: { status: ConversationStatus.RESOLVED, restoredAfterSurvey: true },
      });
    }
  }
}
