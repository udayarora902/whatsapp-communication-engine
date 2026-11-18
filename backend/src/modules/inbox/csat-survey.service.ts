import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ConversationStatus, CsatResponse, CsatStatus, Prisma } from '@prisma/client';
import { Queue, UnrecoverableError } from 'bullmq';
import { DomainError } from '../../common/errors/domain.errors';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { QUEUES } from '../../infra/queue/queue-names';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { isWithinServiceWindow } from '../messaging/service-window';
import { AutomationSenderService } from './automation-sender.service';
import { CSAT_COMMENT_WINDOW_MS, CSAT_JOB_NAME, buildSurveyInteractive, csatJobId } from './csat';
import { InboxSettingsService } from './inbox-settings.service';

export interface CsatJobData {
  organizationId: string;
  conversationId: string;
  resolvedAtEpoch: number;
  sendAtEpoch: number;
}

export interface ResolvedPayload {
  conversationId?: unknown;
  resolvedById?: unknown;
  resolvedAt?: unknown;
  source?: unknown;
}

export const CSAT_EVENTS = { SENT: 'csat.sent', RATED: 'csat.rated' } as const;

// Resolutions that did not come from an agent never trigger a survey.
const NON_HUMAN_SOURCES = new Set(['bulk', 'ai', 'auto_reply', 'system']);
const EXPIRY_LOCK = 'inbox:csat-expiry';

export type CsatJobOutcome =
  | 'sent'
  | 'missing'
  | 'stale'
  | 'disabled'
  | 'excluded'
  | 'window_closed'
  | 'opted_out'
  | 'already_answered';

@Injectable()
export class CsatSurveyService {
  private readonly logger = new Logger(CsatSurveyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: InboxSettingsService,
    private readonly sender: AutomationSenderService,
    private readonly events: DomainEventPublisher,
    private readonly locks: DistributedLockService,
    @InjectQueue(QUEUES.INBOX_AUTOMATION) private readonly queue: Queue<CsatJobData>,
  ) {}

  // Called from the resolve event. The job id carries the resolution instant so a conversation
  // resolved, reopened and resolved again gets one survey per resolution, and double handling of
  // the same event is deduplicated by BullMQ.
  async scheduleOnResolve(
    organizationId: string,
    payload: ResolvedPayload,
  ): Promise<string | null> {
    if (typeof payload.conversationId !== 'string' || typeof payload.resolvedById !== 'string') {
      return null;
    }
    if (typeof payload.source === 'string' && NON_HUMAN_SOURCES.has(payload.source)) {
      return null;
    }
    const settings = await this.settings.get(organizationId);
    if (!settings.csat.enabled || !settings.csat.sendOnResolve) {
      return null;
    }
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: payload.conversationId, organizationId },
    });
    if (!conversation || conversation.status !== ConversationStatus.RESOLVED) {
      return null;
    }
    if (conversation.aiHandling || !conversation.resolvedAt) {
      return null;
    }
    if (conversation.teamId && settings.csat.excludeTeamIds.includes(conversation.teamId)) {
      return null;
    }
    const resolvedAt = conversation.resolvedAt;
    const delayMs = settings.csat.delayMinutes * 60_000;
    const jobId = csatJobId(conversation.id, resolvedAt);
    await this.queue.add(
      CSAT_JOB_NAME,
      {
        organizationId,
        conversationId: conversation.id,
        resolvedAtEpoch: resolvedAt.getTime(),
        sendAtEpoch: resolvedAt.getTime() + delayMs,
      },
      { jobId, delay: Math.max(0, resolvedAt.getTime() + delayMs - Date.now()) },
    );
    return jobId;
  }

  // Processor entry point. Every condition is re-checked because settings and the conversation may
  // have changed during the delay. sentAt is the scheduled instant, so the unique key on
  // (conversationId, sentAt) makes a retried job reuse its row, and the message idempotency key
  // makes the send itself happen once.
  async sendSurvey(data: CsatJobData, now: Date = new Date()): Promise<CsatJobOutcome> {
    const { organizationId } = data;
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: data.conversationId, organizationId },
    });
    if (!conversation) {
      return 'missing';
    }
    if (
      conversation.status !== ConversationStatus.RESOLVED ||
      conversation.resolvedAt?.getTime() !== data.resolvedAtEpoch
    ) {
      return 'stale';
    }
    const { csat } = await this.settings.get(organizationId);
    if (!csat.enabled) {
      return 'disabled';
    }
    if (conversation.teamId && csat.excludeTeamIds.includes(conversation.teamId)) {
      return 'excluded';
    }
    if (!isWithinServiceWindow(conversation, now)) {
      return 'window_closed';
    }
    const contact = await this.prisma.contact.findFirst({
      where: { id: conversation.contactId, organizationId, deletedAt: null },
    });
    if (!contact || contact.optInStatus === 'OPTED_OUT') {
      return 'opted_out';
    }
    const sentAt = new Date(data.sendAtEpoch);
    const { response, created } = await this.findOrCreate(organizationId, conversation, {
      sentAt,
      expiresAt: new Date(sentAt.getTime() + csat.expiresAfterHours * 3600_000),
    });
    if (response.status !== CsatStatus.SENT) {
      return 'already_answered';
    }
    try {
      await this.sender.sendInteractive(
        conversation,
        contact,
        buildSurveyInteractive(response.id, csat.question, csat.scale),
        `csat:${response.id}`,
      );
    } catch (error) {
      // A business rule rejection will not change on retry, so the unsent row is removed and the
      // job ends as terminal. Anything else is retried and reuses the row.
      if (error instanceof DomainError) {
        if (created) {
          await this.prisma.csatResponse.deleteMany({
            where: { id: response.id, organizationId, status: CsatStatus.SENT },
          });
        }
        throw new UnrecoverableError(`CSAT survey rejected: ${error.message}`);
      }
      throw error;
    }
    if (created) {
      this.events.publish(CSAT_EVENTS.SENT, organizationId, {
        csatResponseId: response.id,
        conversationId: conversation.id,
        contactId: contact.id,
      });
    }
    return 'sent';
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
  async sweep(): Promise<number> {
    const lock = await this.locks.acquire(EXPIRY_LOCK, 9 * 60_000);
    if (!lock) {
      return 0;
    }
    try {
      return await this.expire();
    } catch (error) {
      this.logger.error(`CSAT expiry failed: ${(error as Error).message}`);
      return 0;
    } finally {
      await lock.release();
    }
  }

  // Unanswered surveys expire; a rated survey whose comment never came is completed without one.
  // This is a cross tenant maintenance sweep, like the SLA sweep.
  async expire(now: Date = new Date()): Promise<number> {
    const expired = await this.prisma.csatResponse.updateMany({
      where: { status: CsatStatus.SENT, expiresAt: { lt: now } },
      data: { status: CsatStatus.EXPIRED },
    });
    const completed = await this.prisma.csatResponse.updateMany({
      where: {
        status: CsatStatus.AWAITING_COMMENT,
        respondedAt: { lt: new Date(now.getTime() - CSAT_COMMENT_WINDOW_MS) },
      },
      data: { status: CsatStatus.COMPLETED },
    });
    return expired.count + completed.count;
  }

  private async findOrCreate(
    organizationId: string,
    conversation: {
      id: string;
      contactId: string;
      assigneeId: string | null;
      teamId: string | null;
    },
    times: { sentAt: Date; expiresAt: Date },
  ): Promise<{ response: CsatResponse; created: boolean }> {
    const where = {
      conversationId_sentAt: { conversationId: conversation.id, sentAt: times.sentAt },
    };
    const existing = await this.prisma.csatResponse.findUnique({ where });
    if (existing && existing.organizationId === organizationId) {
      return { response: existing, created: false };
    }
    try {
      const response = await this.prisma.csatResponse.create({
        data: {
          organizationId,
          conversationId: conversation.id,
          contactId: conversation.contactId,
          assigneeId: conversation.assigneeId,
          teamId: conversation.teamId,
          status: CsatStatus.SENT,
          sentAt: times.sentAt,
          expiresAt: times.expiresAt,
        },
      });
      return { response, created: true };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return {
          response: await this.prisma.csatResponse.findUniqueOrThrow({ where }),
          created: false,
        };
      }
      throw error;
    }
  }
}
