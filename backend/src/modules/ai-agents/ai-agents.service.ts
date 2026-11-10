import { Injectable } from '@nestjs/common';
import { AiAgent, AiAgentStatus, Prisma } from '@prisma/client';
import { paginate, Paginated, PaginationQueryDto } from '../../common/dto/pagination.dto';
import {
  ConflictDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  normalizeAgentSettings,
  normalizeEscalationRules,
  normalizeResponseRules,
} from './ai-agents.types';
import { CreateAiAgentDto, UpdateAiAgentDto } from './dto/ai-agents.dto';
import { LlmProviderRegistry } from './llm/llm-provider.registry';

@Injectable()
export class AiAgentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmProviderRegistry,
  ) {}

  async list(organizationId: string, query: PaginationQueryDto): Promise<Paginated<AiAgent>> {
    const where: Prisma.AiAgentWhereInput = { organizationId, deletedAt: null };
    const [items, total] = await Promise.all([
      this.prisma.aiAgent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.aiAgent.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async getById(organizationId: string, id: string) {
    const agent = await this.prisma.aiAgent.findFirst({
      where: { id, organizationId, deletedAt: null },
      include: { tools: { orderBy: { createdAt: 'asc' } } },
    });
    if (!agent) {
      throw new NotFoundDomainError('AI agent', id);
    }
    return agent;
  }

  async create(
    organizationId: string,
    createdById: string | undefined,
    dto: CreateAiAgentDto,
  ): Promise<AiAgent> {
    const provider = dto.provider ?? this.llm.defaultProviderKey;
    await this.assertKnowledgeSources(organizationId, dto.knowledgeSourceIds);
    await this.assertTeam(organizationId, dto.escalationRules?.teamId);
    await this.assertChannels(organizationId, dto.settings?.channelIds);
    try {
      return await this.prisma.aiAgent.create({
        data: {
          organizationId,
          createdById,
          name: dto.name,
          description: dto.description,
          provider,
          model: dto.model ?? this.llm.defaultModelFor(provider),
          instructions: dto.instructions,
          personality: dto.personality,
          language: dto.language ?? 'en',
          temperature: dto.temperature ?? 0.3,
          maxOutputTokens: dto.maxOutputTokens ?? 1024,
          maxTurnsPerConversation: dto.maxTurnsPerConversation ?? 20,
          responseRules: this.json(normalizeResponseRules(dto.responseRules ?? {})),
          escalationRules: this.json(normalizeEscalationRules(dto.escalationRules ?? {})),
          settings: this.json(normalizeAgentSettings(dto.settings ?? {})),
          knowledgeSourceIds: dto.knowledgeSourceIds ?? [],
        },
      });
    } catch (error) {
      throw this.mapUniqueError(error, dto.name);
    }
  }

  async update(organizationId: string, id: string, dto: UpdateAiAgentDto): Promise<AiAgent> {
    const agent = await this.getById(organizationId, id);
    await this.assertKnowledgeSources(organizationId, dto.knowledgeSourceIds);
    await this.assertTeam(organizationId, dto.escalationRules?.teamId);
    await this.assertChannels(organizationId, dto.settings?.channelIds);
    const data: Prisma.AiAgentUpdateInput = {
      name: dto.name,
      description: dto.description,
      provider: dto.provider,
      model: dto.model,
      instructions: dto.instructions,
      personality: dto.personality,
      language: dto.language,
      temperature: dto.temperature,
      maxOutputTokens: dto.maxOutputTokens,
      maxTurnsPerConversation: dto.maxTurnsPerConversation,
      knowledgeSourceIds: dto.knowledgeSourceIds,
    };
    if (dto.provider && !dto.model && dto.provider !== agent.provider) {
      data.model = this.llm.defaultModelFor(dto.provider);
    }
    // Nested JSON settings are merged so a partial update does not wipe unrelated rules.
    if (dto.responseRules) {
      data.responseRules = this.json(
        normalizeResponseRules({ ...this.obj(agent.responseRules), ...dto.responseRules }),
      );
    }
    if (dto.escalationRules) {
      data.escalationRules = this.json(
        normalizeEscalationRules({ ...this.obj(agent.escalationRules), ...dto.escalationRules }),
      );
    }
    if (dto.settings) {
      data.settings = this.json(
        normalizeAgentSettings({ ...this.obj(agent.settings), ...dto.settings }),
      );
    }
    try {
      return await this.prisma.aiAgent.update({ where: { id: agent.id }, data });
    } catch (error) {
      throw this.mapUniqueError(error, dto.name ?? agent.name);
    }
  }

  async setStatus(organizationId: string, id: string, status: AiAgentStatus): Promise<AiAgent> {
    const agent = await this.getById(organizationId, id);
    if (status === 'ACTIVE') {
      // Fails fast with AI_PROVIDER_NOT_CONFIGURED instead of failing on the first customer message.
      this.llm.getChatProvider(agent.provider);
    }
    return this.prisma.aiAgent.update({ where: { id: agent.id }, data: { status } });
  }

  async remove(organizationId: string, id: string): Promise<void> {
    const agent = await this.getById(organizationId, id);
    // Soft delete keeps run history; the unique name is released by suffixing it.
    await this.prisma.$transaction([
      this.prisma.aiAgent.update({
        where: { id: agent.id },
        data: {
          deletedAt: new Date(),
          status: 'PAUSED',
          name: `${agent.name} (deleted ${agent.id.slice(0, 8)})`,
        },
      }),
      this.prisma.conversation.updateMany({
        where: { organizationId, aiAgentId: agent.id },
        data: { aiHandling: false, aiAgentId: null },
      }),
    ]);
  }

  private async assertKnowledgeSources(
    organizationId: string,
    ids: string[] | undefined,
  ): Promise<void> {
    if (!ids || ids.length === 0) {
      return;
    }
    const unique = Array.from(new Set(ids));
    const count = await this.prisma.knowledgeSource.count({
      where: { organizationId, id: { in: unique } },
    });
    if (count !== unique.length) {
      throw new ValidationDomainError(
        'One or more knowledge sources do not exist in this organization',
      );
    }
  }

  private async assertTeam(organizationId: string, teamId: string | undefined): Promise<void> {
    if (!teamId) {
      return;
    }
    const team = await this.prisma.team.findFirst({
      where: { id: teamId, organizationId },
      select: { id: true },
    });
    if (!team) {
      throw new ValidationDomainError('Escalation team does not exist in this organization');
    }
  }

  private async assertChannels(organizationId: string, ids: string[] | undefined): Promise<void> {
    if (!ids || ids.length === 0) {
      return;
    }
    const unique = Array.from(new Set(ids));
    const count = await this.prisma.channel.count({
      where: { organizationId, id: { in: unique }, deletedAt: null },
    });
    if (count !== unique.length) {
      throw new ValidationDomainError('One or more channels do not exist in this organization');
    }
  }

  private mapUniqueError(error: unknown, name: string): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return new ConflictDomainError(`An AI agent named "${name}" already exists`);
    }
    return error;
  }

  private obj(value: Prisma.JsonValue): Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private json(value: object): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
