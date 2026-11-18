import { Injectable } from '@nestjs/common';
import { AutoReplyMatch, AutoReplyRule, Prisma, Priority } from '@prisma/client';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { Paginated, paginate } from '../../common/dto/pagination.dto';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { findMatchingRules, regexProblem } from './auto-reply-matcher';
import {
  CreateAutoReplyDto,
  ListAutoRepliesQueryDto,
  TestAutoReplyDto,
  UpdateAutoReplyDto,
} from './dto/auto-replies.dto';
import { asRecord } from './inbox.types';

export interface AutoReplyResponse {
  type: 'TEXT' | 'TEMPLATE' | 'INTERACTIVE';
  text?: string;
  template?: { name: string; language: string; components?: Array<Record<string, unknown>> };
  interactive?: Record<string, unknown>;
}

export interface AutoReplyActions {
  addTags?: string[];
  assignTeamId?: string;
  setPriority?: Priority;
  markResolved?: boolean;
}

// Active rules are few per tenant; the cap keeps evaluation bounded for pathological tenants.
export const MAX_ACTIVE_RULES = 200;

export function readResponse(rule: Pick<AutoReplyRule, 'response'>): AutoReplyResponse {
  return asRecord(rule.response) as unknown as AutoReplyResponse;
}

export function readActions(rule: Pick<AutoReplyRule, 'actions'>): AutoReplyActions {
  return asRecord(rule.actions) as AutoReplyActions;
}

@Injectable()
export class AutoRepliesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    organizationId: string,
    query: ListAutoRepliesQueryDto,
  ): Promise<Paginated<AutoReplyRule>> {
    const where: Prisma.AutoReplyRuleWhereInput = { organizationId, isActive: query.isActive };
    const [items, total] = await Promise.all([
      this.prisma.autoReplyRule.findMany({
        where,
        orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.autoReplyRule.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async get(organizationId: string, id: string): Promise<AutoReplyRule> {
    const rule = await this.prisma.autoReplyRule.findFirst({ where: { id, organizationId } });
    if (!rule) {
      throw new NotFoundDomainError('Auto reply rule', id);
    }
    return rule;
  }

  activeRules(organizationId: string): Promise<AutoReplyRule[]> {
    return this.prisma.autoReplyRule.findMany({
      where: { organizationId, isActive: true },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
      take: MAX_ACTIVE_RULES,
    });
  }

  async create(
    organizationId: string,
    dto: CreateAutoReplyDto,
    principal: AuthPrincipal,
  ): Promise<AutoReplyRule> {
    const keywords = dto.keywords ?? [];
    await this.validate(organizationId, dto.matchType, keywords, dto);
    const rule = await this.prisma.autoReplyRule.create({
      data: {
        organizationId,
        name: dto.name.trim(),
        matchType: dto.matchType,
        keywords,
        channelIds: dto.channelIds ?? [],
        response: this.toJson(dto.response),
        priority: dto.priority ?? 100,
        cooldownMinutes: dto.cooldownMinutes ?? 60,
        onlyOutsideBusinessHours: dto.onlyOutsideBusinessHours ?? false,
        actions: this.toJson(dto.actions ?? {}),
        isActive: dto.isActive ?? true,
      },
    });
    await this.record(principal, 'auto_reply.created', rule);
    return rule;
  }

  async update(
    organizationId: string,
    id: string,
    dto: UpdateAutoReplyDto,
    principal: AuthPrincipal,
  ): Promise<AutoReplyRule> {
    const current = await this.get(organizationId, id);
    const matchType = dto.matchType ?? current.matchType;
    const keywords = dto.keywords ?? current.keywords;
    await this.validate(organizationId, matchType, keywords, dto);
    await this.prisma.autoReplyRule.updateMany({
      where: { id, organizationId },
      data: {
        name: dto.name?.trim(),
        matchType: dto.matchType,
        keywords: dto.keywords,
        channelIds: dto.channelIds,
        response: dto.response ? this.toJson(dto.response) : undefined,
        priority: dto.priority,
        cooldownMinutes: dto.cooldownMinutes,
        onlyOutsideBusinessHours: dto.onlyOutsideBusinessHours,
        actions: dto.actions ? this.toJson(dto.actions) : undefined,
        isActive: dto.isActive,
      },
    });
    const rule = await this.get(organizationId, id);
    await this.record(principal, 'auto_reply.updated', rule);
    return rule;
  }

  async remove(organizationId: string, id: string, principal: AuthPrincipal): Promise<void> {
    const rule = await this.get(organizationId, id);
    await this.prisma.autoReplyRule.deleteMany({ where: { id, organizationId } });
    await this.record(principal, 'auto_reply.deleted', rule);
  }

  // Dry run of the matcher over active rules. Cooldowns and conversation state are not considered
  // because there is no conversation; the response says which rule would be the first candidate.
  async test(organizationId: string, dto: TestAutoReplyDto) {
    if (!dto.text && !dto.replyId && !dto.replyTitle) {
      throw new ValidationDomainError('Provide text, replyId or replyTitle to test');
    }
    const matches = findMatchingRules(await this.activeRules(organizationId), dto);
    const [first] = matches;
    return {
      matched: Boolean(first),
      rule: first
        ? { id: first.id, name: first.name, matchType: first.matchType, priority: first.priority }
        : null,
      response: first ? readResponse(first) : null,
      otherMatches: matches.slice(1).map((r) => ({ id: r.id, name: r.name })),
    };
  }

  private async validate(
    organizationId: string,
    matchType: AutoReplyMatch,
    keywords: string[],
    dto: Partial<CreateAutoReplyDto>,
  ): Promise<void> {
    if (matchType !== AutoReplyMatch.ANY && keywords.length === 0) {
      throw new ValidationDomainError('At least one keyword is required for this match type');
    }
    if (matchType === AutoReplyMatch.REGEX) {
      for (const pattern of keywords) {
        const problem = regexProblem(pattern);
        if (problem) {
          throw new ValidationDomainError('Regular expression is not allowed', {
            pattern,
            reason: problem,
          });
        }
      }
    }
    const response = dto.response;
    if (response) {
      const missing =
        (response.type === 'TEXT' && !response.text?.trim()) ||
        (response.type === 'TEMPLATE' && !response.template) ||
        (response.type === 'INTERACTIVE' && !response.interactive);
      if (missing) {
        throw new ValidationDomainError(`A ${response.type} response is missing its content`);
      }
    }
    if (dto.channelIds?.length) {
      const found = await this.prisma.channel.count({
        where: { organizationId, id: { in: dto.channelIds } },
      });
      if (found !== new Set(dto.channelIds).size) {
        throw new ValidationDomainError('Some channels do not exist', {
          channelIds: dto.channelIds,
        });
      }
    }
    const teamId = dto.actions?.assignTeamId;
    if (teamId) {
      const team = await this.prisma.team.findFirst({ where: { id: teamId, organizationId } });
      if (!team) {
        throw new NotFoundDomainError('Team', teamId);
      }
    }
  }

  private toJson(value: object): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private record(principal: AuthPrincipal, action: string, rule: AutoReplyRule): Promise<void> {
    return this.audit.recordFor(principal, {
      action,
      resourceType: 'auto_reply_rule',
      resourceId: rule.id,
      metadata: { name: rule.name, matchType: rule.matchType },
    });
  }
}
