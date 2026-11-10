import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AiRunFeedbackDto, FeedbackRating } from './dto/ai-run-feedback.dto';

export const FEEDBACK_ACTION = 'ai_run.feedback';
export const FEEDBACK_RESOURCE = 'ai_run';
const RECENT_FEEDBACK = 20;

// Feedback lives in the audit log because the AI schema has no feedback table; the audit row
// already records who rated, when, and on which run.
@Injectable()
export class AiRunFeedbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async submit(
    principal: AuthPrincipal,
    organizationId: string,
    agentId: string,
    dto: AiRunFeedbackDto,
  ) {
    const run = await this.prisma.aiRun.findFirst({
      where: { id: dto.runId, organizationId, agentId },
      select: { id: true },
    });
    if (!run) {
      throw new NotFoundDomainError('AI run', dto.runId);
    }
    const comment = dto.comment?.trim() || undefined;
    await this.audit.recordFor(principal, {
      organizationId,
      action: FEEDBACK_ACTION,
      resourceType: FEEDBACK_RESOURCE,
      resourceId: run.id,
      metadata: { agentId, rating: dto.rating, ...(comment ? { comment } : {}) },
    });
    return { runId: run.id, rating: dto.rating, comment: comment ?? null };
  }

  async summary(organizationId: string, agentId: string) {
    const agent = await this.prisma.aiAgent.findFirst({
      where: { id: agentId, organizationId },
      select: { id: true },
    });
    if (!agent) {
      throw new NotFoundDomainError('AI agent', agentId);
    }
    const base: Prisma.AuditLogWhereInput = {
      organizationId,
      action: FEEDBACK_ACTION,
      resourceType: FEEDBACK_RESOURCE,
      metadata: { path: ['agentId'], equals: agentId },
    };
    const withRating = (rating: FeedbackRating): Prisma.AuditLogWhereInput => ({
      AND: [base, { metadata: { path: ['rating'], equals: rating } }],
    });
    const [up, down, recent] = await Promise.all([
      this.prisma.auditLog.count({ where: withRating('up') }),
      this.prisma.auditLog.count({ where: withRating('down') }),
      this.prisma.auditLog.findMany({
        where: base,
        orderBy: { createdAt: 'desc' },
        take: RECENT_FEEDBACK,
        select: { id: true, resourceId: true, actorUserId: true, metadata: true, createdAt: true },
      }),
    ]);
    const total = up + down;
    return {
      agentId,
      up,
      down,
      total,
      positiveRate: total > 0 ? up / total : null,
      recent: recent.map((row) => {
        const meta = (row.metadata ?? {}) as { rating?: string; comment?: string };
        return {
          id: row.id,
          runId: row.resourceId,
          actorUserId: row.actorUserId,
          rating: meta.rating ?? null,
          comment: meta.comment ?? null,
          createdAt: row.createdAt,
        };
      }),
    };
  }
}
