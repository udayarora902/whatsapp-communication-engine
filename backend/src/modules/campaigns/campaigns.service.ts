import { Injectable } from '@nestjs/common';
import { Campaign, CampaignStatus, Channel, MessageTemplate, Prisma } from '@prisma/client';
import { paginate } from '../../common/dto/pagination.dto';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CampaignAbConfigService, PreparedAbTest } from './ab/campaign-ab-config.service';
import { CampaignAudience } from './campaigns.contracts';
import { assertCardHeaderKeys } from './campaign-carousel';
import { CampaignRefsService } from './campaign-refs.service';
import { assertDeletable, assertEditable } from './campaign-state-machine';
import { computeStats, readStats } from './campaign-stats';
import { ListCampaignsQueryDto, ListRecipientsQueryDto } from './dto/campaign-query.dto';
import { CreateCampaignDto } from './dto/create-campaign.dto';
import { UpdateCampaignDto } from './dto/update-campaign.dto';

export type CampaignWithRefs = Campaign & { channel: Channel; template: MessageTemplate | null };

const CHANNEL_SUMMARY = { select: { id: true, name: true, provider: true, status: true } } as const;
const TEMPLATE_SUMMARY = {
  select: { id: true, name: true, language: true, status: true, category: true },
} as const;
const REFS_INCLUDE = {
  channel: CHANNEL_SUMMARY,
  template: TEMPLATE_SUMMARY,
  campaignVariants: { orderBy: { key: 'asc' } },
} satisfies Prisma.CampaignInclude;

export interface CreateCampaignOptions {
  sourceCampaignId?: string;
}

function abJson(prepared: PreparedAbTest | null): Prisma.InputJsonObject | typeof Prisma.DbNull {
  return prepared ? (prepared.config as unknown as Prisma.InputJsonObject) : Prisma.DbNull;
}

@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refs: CampaignRefsService,
    private readonly abConfig: CampaignAbConfigService,
  ) {}

  async create(
    organizationId: string,
    principal: AuthPrincipal,
    dto: CreateCampaignDto,
    options: CreateCampaignOptions = {},
  ) {
    assertCardHeaderKeys(organizationId, dto.variableMapping);
    const channel = await this.refs.assertChannel(organizationId, dto.channelId);
    if (dto.templateId) {
      await this.refs.assertTemplate(organizationId, dto.channelId, dto.templateId);
    }
    const audience = await this.refs.normalizeAudience(organizationId, dto.audience);
    const ab = await this.abConfig.prepare(organizationId, channel, dto.templateId, dto.abTest);
    const campaign = await this.prisma.runInTransaction(async (tx) => {
      const row = await tx.campaign.create({
        data: {
          organizationId,
          channelId: dto.channelId,
          templateId: dto.templateId,
          segmentId: audience.segmentId,
          name: dto.name,
          description: dto.description,
          audience: audience as Prisma.InputJsonObject,
          variableMapping: (dto.variableMapping ?? {}) as Prisma.InputJsonObject,
          mediaKey: dto.mediaKey,
          scheduledAt: dto.scheduledAt,
          timezone: dto.timezone,
          throttlePerSecond: dto.throttlePerSecond ?? 20,
          batchSize: dto.batchSize ?? 500,
          requiresApproval: dto.requiresApproval ?? false,
          trackLinks: dto.trackLinks ?? true,
          abTest: abJson(ab),
          sourceCampaignId: options.sourceCampaignId,
          createdById: principal.userId,
          stats: computeStats({}) as unknown as Prisma.InputJsonObject,
        },
      });
      await this.abConfig.replaceVariants(tx, row.id, ab);
      return tx.campaign.findUniqueOrThrow({ where: { id: row.id }, include: REFS_INCLUDE });
    });
    await this.audit.recordFor(principal, {
      action: 'campaign.created',
      resourceType: 'campaign',
      resourceId: campaign.id,
      metadata: {
        name: campaign.name,
        channelId: campaign.channelId,
        abTest: ab !== null,
        sourceCampaignId: options.sourceCampaignId,
      },
    });
    return campaign;
  }

  async update(
    organizationId: string,
    principal: AuthPrincipal,
    id: string,
    dto: UpdateCampaignDto,
  ) {
    const existing = await this.findOrThrow(organizationId, id);
    assertEditable(existing.status);
    assertCardHeaderKeys(organizationId, dto.variableMapping);
    const channelId = dto.channelId ?? existing.channelId;
    if (dto.channelId && dto.channelId !== existing.channelId) {
      await this.refs.assertChannel(organizationId, dto.channelId);
    }
    if (dto.abTest === undefined) {
      await this.abConfig.assertChannelChangeAllowed(existing, channelId);
    }
    const templateId = dto.templateId === undefined ? existing.templateId : dto.templateId;
    if (templateId && (templateId !== existing.templateId || channelId !== existing.channelId)) {
      await this.refs.assertTemplate(organizationId, channelId, templateId);
    }
    const audience = dto.audience
      ? await this.refs.normalizeAudience(organizationId, dto.audience)
      : (existing.audience as CampaignAudience);
    const ab =
      dto.abTest === undefined
        ? undefined
        : await this.abConfig.prepare(
            organizationId,
            await this.refs.assertChannel(organizationId, channelId),
            templateId,
            dto.abTest,
          );
    // Editing an approved campaign invalidates the approval so the approver sees the final content.
    const clearsApproval = existing.requiresApproval && existing.approvedAt !== null;
    const nextStatus: CampaignStatus =
      clearsApproval && existing.status === 'SCHEDULED' ? 'DRAFT' : existing.status;
    const updated = await this.prisma.runInTransaction(async (tx) => {
      await tx.campaign.update({
        where: { id: existing.id },
        data: {
          channelId,
          templateId,
          segmentId: audience.segmentId ?? null,
          name: dto.name,
          description: dto.description,
          audience: audience as Prisma.InputJsonObject,
          variableMapping: dto.variableMapping as Prisma.InputJsonObject | undefined,
          mediaKey: dto.mediaKey,
          scheduledAt: dto.scheduledAt,
          timezone: dto.timezone,
          throttlePerSecond: dto.throttlePerSecond,
          batchSize: dto.batchSize,
          requiresApproval: dto.requiresApproval,
          trackLinks: dto.trackLinks,
          abTest: ab === undefined ? undefined : abJson(ab),
          approvedAt: clearsApproval ? null : undefined,
          approvedById: clearsApproval ? null : undefined,
          status: nextStatus,
        },
      });
      if (ab !== undefined) {
        await this.abConfig.replaceVariants(tx, existing.id, ab);
      }
      return tx.campaign.findUniqueOrThrow({ where: { id: existing.id }, include: REFS_INCLUDE });
    });
    await this.audit.recordFor(principal, {
      action: 'campaign.updated',
      resourceType: 'campaign',
      resourceId: id,
      metadata: { fields: Object.keys(dto), approvalCleared: clearsApproval },
    });
    return updated;
  }

  async remove(organizationId: string, principal: AuthPrincipal, id: string): Promise<void> {
    const existing = await this.findOrThrow(organizationId, id);
    assertDeletable(existing.status);
    await this.prisma.campaign.update({
      where: { id: existing.id },
      data: { deletedAt: new Date() },
    });
    await this.audit.recordFor(principal, {
      action: 'campaign.deleted',
      resourceType: 'campaign',
      resourceId: id,
    });
  }

  async getById(organizationId: string, id: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId, deletedAt: null },
      include: REFS_INCLUDE,
    });
    if (!campaign) {
      throw new NotFoundDomainError('Campaign', id);
    }
    return { ...campaign, stats: this.presentStats(campaign) };
  }

  async list(organizationId: string, query: ListCampaignsQueryDto) {
    const where: Prisma.CampaignWhereInput = {
      organizationId,
      deletedAt: null,
      status: query.status,
      channelId: query.channelId,
      name: query.search ? { contains: query.search, mode: 'insensitive' } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.campaign.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
        include: { channel: CHANNEL_SUMMARY, template: TEMPLATE_SUMMARY },
      }),
      this.prisma.campaign.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async listRecipients(organizationId: string, id: string, query: ListRecipientsQueryDto) {
    const campaign = await this.findOrThrow(organizationId, id);
    const where: Prisma.CampaignRecipientWhereInput = {
      campaignId: campaign.id,
      status: query.status,
    };
    const [items, total] = await Promise.all([
      this.prisma.campaignRecipient.findMany({
        where,
        orderBy: [{ batchNumber: 'asc' }, { createdAt: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
        include: {
          contact: { select: { id: true, fullName: true, firstName: true, phoneE164: true } },
        },
      }),
      this.prisma.campaignRecipient.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async findOrThrow(organizationId: string, id: string): Promise<Campaign> {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId, deletedAt: null },
    });
    if (!campaign) {
      throw new NotFoundDomainError('Campaign', id);
    }
    return campaign;
  }

  async findWithRefsOrThrow(organizationId: string, id: string): Promise<CampaignWithRefs> {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId, deletedAt: null },
      include: { channel: true, template: true },
    });
    if (!campaign) {
      throw new NotFoundDomainError('Campaign', id);
    }
    return campaign;
  }

  // Stats stored on the row are authoritative once a campaign runs; drafts show zeroed counters.
  private presentStats(campaign: Campaign) {
    const stored = readStats(campaign.stats);
    return Object.keys(stored).length > 0 ? stored : computeStats({});
  }
}
