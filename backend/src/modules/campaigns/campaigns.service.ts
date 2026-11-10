import { Injectable } from '@nestjs/common';
import { Campaign, CampaignStatus, Channel, MessageTemplate, Prisma } from '@prisma/client';
import { paginate } from '../../common/dto/pagination.dto';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CampaignAudience } from './campaigns.contracts';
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

@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(organizationId: string, principal: AuthPrincipal, dto: CreateCampaignDto) {
    await this.assertChannel(organizationId, dto.channelId);
    if (dto.templateId) {
      await this.assertTemplate(organizationId, dto.channelId, dto.templateId);
    }
    const audience = await this.normalizeAudience(organizationId, dto.audience);
    const campaign = await this.prisma.campaign.create({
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
        createdById: principal.userId,
        stats: computeStats({}) as unknown as Prisma.InputJsonObject,
      },
      include: { channel: CHANNEL_SUMMARY, template: TEMPLATE_SUMMARY },
    });
    await this.audit.recordFor(principal, {
      action: 'campaign.created',
      resourceType: 'campaign',
      resourceId: campaign.id,
      metadata: { name: campaign.name, channelId: campaign.channelId },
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
    const channelId = dto.channelId ?? existing.channelId;
    if (dto.channelId && dto.channelId !== existing.channelId) {
      await this.assertChannel(organizationId, dto.channelId);
    }
    const templateId = dto.templateId === undefined ? existing.templateId : dto.templateId;
    if (templateId && (templateId !== existing.templateId || channelId !== existing.channelId)) {
      await this.assertTemplate(organizationId, channelId, templateId);
    }
    const audience = dto.audience
      ? await this.normalizeAudience(organizationId, dto.audience)
      : (existing.audience as CampaignAudience);
    // Editing an approved campaign invalidates the approval so the approver sees the final content.
    const clearsApproval = existing.requiresApproval && existing.approvedAt !== null;
    const nextStatus: CampaignStatus =
      clearsApproval && existing.status === 'SCHEDULED' ? 'DRAFT' : existing.status;
    const updated = await this.prisma.campaign.update({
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
        approvedAt: clearsApproval ? null : undefined,
        approvedById: clearsApproval ? null : undefined,
        status: nextStatus,
      },
      include: { channel: CHANNEL_SUMMARY, template: TEMPLATE_SUMMARY },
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
      include: { channel: CHANNEL_SUMMARY, template: TEMPLATE_SUMMARY },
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

  private async assertChannel(organizationId: string, channelId: string): Promise<Channel> {
    const channel = await this.prisma.channel.findFirst({
      where: { id: channelId, organizationId, deletedAt: null },
    });
    if (!channel) {
      throw new NotFoundDomainError('Channel', channelId);
    }
    if (channel.status !== 'CONNECTED') {
      throw new ValidationDomainError('Channel is not connected', {
        channelId,
        status: channel.status,
      });
    }
    return channel;
  }

  private async assertTemplate(organizationId: string, channelId: string, templateId: string) {
    const template = await this.prisma.messageTemplate.findFirst({
      where: { id: templateId, organizationId, channelId },
    });
    if (!template) {
      throw new NotFoundDomainError('Template', templateId);
    }
    if (template.status !== 'APPROVED') {
      throw new ValidationDomainError('Template is not approved', {
        templateId,
        status: template.status,
      });
    }
    return template;
  }

  private async normalizeAudience(
    organizationId: string,
    audience?: CampaignAudience,
  ): Promise<CampaignAudience> {
    const out: CampaignAudience = {};
    if (!audience) {
      return out;
    }
    if (audience.segmentId) {
      const segment = await this.prisma.segment.findFirst({
        where: { id: audience.segmentId, organizationId },
      });
      if (!segment) {
        throw new NotFoundDomainError('Segment', audience.segmentId);
      }
      out.segmentId = segment.id;
    }
    if (audience.contactIds?.length) {
      out.contactIds = Array.from(new Set(audience.contactIds));
    }
    if (audience.tagIds?.length) {
      out.tagIds = Array.from(new Set(audience.tagIds));
    }
    if (audience.rules) {
      out.rules = audience.rules;
    }
    return out;
  }
}
