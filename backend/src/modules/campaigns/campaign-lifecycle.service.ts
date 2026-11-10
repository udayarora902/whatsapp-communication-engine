import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ActorType, Campaign, CampaignStatus, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import {
  ForbiddenDomainError,
  InvalidStateDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { defaultJobOptions } from '../../infra/queue/job-options';
import { QUEUES } from '../../infra/queue/queue-names';
import { AuditService } from '../audit/audit.service';
import { CampaignQuotaService } from './campaign-quota.service';
import { OrchestrationJobData, orchestrationJobId } from './campaigns.contracts';
import { CampaignWithRefs, CampaignsService } from './campaigns.service';
import {
  STARTABLE_STATUSES,
  assertTransition,
  canTransition,
  isTerminal,
  timestampFieldFor,
} from './campaign-state-machine';
import { SKIP_REASONS } from './campaign-exclusions';
import { ScheduleCampaignDto } from './dto/campaign-actions.dto';

@Injectable()
export class CampaignLifecycleService {
  private readonly logger = new Logger(CampaignLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly campaigns: CampaignsService,
    private readonly quota: CampaignQuotaService,
    @InjectQueue(QUEUES.CAMPAIGN_ORCHESTRATION) private readonly orchestration: Queue,
  ) {}

  async submitForApproval(organizationId: string, principal: AuthPrincipal, id: string) {
    const campaign = await this.campaigns.findOrThrow(organizationId, id);
    if (!campaign.requiresApproval) {
      throw new ValidationDomainError('Campaign does not require approval');
    }
    return this.transition(campaign, 'PENDING_APPROVAL', principal, 'submitted');
  }

  async approve(organizationId: string, principal: AuthPrincipal, id: string) {
    const campaign = await this.campaigns.findWithRefsOrThrow(organizationId, id);
    if (campaign.status !== 'PENDING_APPROVAL') {
      throw new InvalidStateDomainError('Campaign is not awaiting approval', {
        status: campaign.status,
      });
    }
    if (principal.userId && campaign.createdById === principal.userId) {
      const allowSelf = await this.allowsSelfApproval(organizationId);
      if (!allowSelf) {
        throw new ForbiddenDomainError('Campaign creators cannot approve their own campaigns');
      }
    }
    this.assertRunnable(campaign, { ignoreApproval: true });
    // An approved campaign with a date waits for the scheduler; without one it returns to DRAFT
    // carrying the approval so it can be started manually.
    const target: CampaignStatus = campaign.scheduledAt ? 'SCHEDULED' : 'DRAFT';
    return this.transition(campaign, target, principal, 'approved', {
      approvedAt: new Date(),
      approvedById: principal.userId ?? null,
    });
  }

  async reject(organizationId: string, principal: AuthPrincipal, id: string, reason?: string) {
    const campaign = await this.campaigns.findOrThrow(organizationId, id);
    if (campaign.status !== 'PENDING_APPROVAL') {
      throw new InvalidStateDomainError('Campaign is not awaiting approval', {
        status: campaign.status,
      });
    }
    return this.transition(campaign, 'DRAFT', principal, 'rejected', {}, { reason });
  }

  async schedule(
    organizationId: string,
    principal: AuthPrincipal,
    id: string,
    dto: ScheduleCampaignDto,
  ) {
    const campaign = await this.campaigns.findWithRefsOrThrow(organizationId, id);
    const scheduledAt = dto.scheduledAt ?? campaign.scheduledAt;
    if (!scheduledAt) {
      throw new ValidationDomainError('scheduledAt is required to schedule a campaign');
    }
    if (scheduledAt.getTime() <= Date.now()) {
      throw new ValidationDomainError('scheduledAt must be in the future');
    }
    this.assertRunnable(campaign);
    const data = { scheduledAt, timezone: dto.timezone ?? campaign.timezone };
    if (campaign.status === 'SCHEDULED') {
      const updated = await this.prisma.campaign.update({ where: { id: campaign.id }, data });
      await this.recordAudit(principal, campaign, 'rescheduled', {
        scheduledAt: scheduledAt.toISOString(),
      });
      return updated;
    }
    return this.transition(campaign, 'SCHEDULED', principal, 'scheduled', data, {
      scheduledAt: scheduledAt.toISOString(),
    });
  }

  async start(organizationId: string, principal: AuthPrincipal, id: string) {
    const campaign = await this.campaigns.findWithRefsOrThrow(organizationId, id);
    if (!STARTABLE_STATUSES.includes(campaign.status)) {
      throw new InvalidStateDomainError(`Campaign in status ${campaign.status} cannot be started`, {
        status: campaign.status,
      });
    }
    this.assertRunnable(campaign);
    await this.quota.assertCanStart(organizationId, campaign.id);
    const updated = await this.transition(campaign, 'QUEUING', principal, 'started');
    await this.enqueueOrchestration(organizationId, campaign.id);
    return updated;
  }

  async pause(organizationId: string, principal: AuthPrincipal, id: string) {
    const campaign = await this.campaigns.findOrThrow(organizationId, id);
    return this.transition(campaign, 'PAUSED', principal, 'paused');
  }

  async resume(organizationId: string, principal: AuthPrincipal, id: string) {
    const campaign = await this.campaigns.findOrThrow(organizationId, id);
    return this.transition(campaign, 'RUNNING', principal, 'resumed', { pausedAt: null });
  }

  async cancel(organizationId: string, principal: AuthPrincipal, id: string) {
    const campaign = await this.campaigns.findOrThrow(organizationId, id);
    const updated = await this.transition(campaign, 'CANCELLED', principal, 'cancelled');
    // Pending recipients are skipped here as well as in the batch processor so the stats are
    // correct even when no further batch job runs.
    await this.prisma.campaignRecipient.updateMany({
      where: { campaignId: campaign.id, status: 'PENDING' },
      data: { status: 'SKIPPED', skippedReason: SKIP_REASONS.CANCELLED },
    });
    return updated;
  }

  // Used by the scheduler and processors. Returns false when another actor already moved the
  // campaign out of the expected status, which callers treat as "nothing to do".
  async systemTransition(
    organizationId: string,
    campaignId: string,
    from: CampaignStatus,
    to: CampaignStatus,
    data: Prisma.CampaignUpdateManyMutationInput = {},
    metadata: Record<string, unknown> = {},
  ): Promise<boolean> {
    if (!canTransition(from, to)) {
      this.logger.warn(
        `Ignoring invalid system transition ${from} to ${to} for campaign ${campaignId}`,
      );
      return false;
    }
    const result = await this.prisma.campaign.updateMany({
      where: { id: campaignId, organizationId, status: from },
      data: { ...data, status: to, ...this.timestampData(to) },
    });
    if (result.count === 0) {
      return false;
    }
    await this.audit.record({
      organizationId,
      actorType: ActorType.SYSTEM,
      action: `campaign.${to.toLowerCase()}`,
      resourceType: 'campaign',
      resourceId: campaignId,
      metadata: { from, to, ...metadata },
    });
    return true;
  }

  async enqueueOrchestration(organizationId: string, campaignId: string): Promise<void> {
    const data: OrchestrationJobData = { organizationId, campaignId };
    await this.orchestration.add('orchestrate', data, {
      ...defaultJobOptions,
      jobId: orchestrationJobId(campaignId),
    });
  }

  private async transition(
    campaign: Campaign,
    to: CampaignStatus,
    principal: AuthPrincipal,
    action: string,
    data: Prisma.CampaignUpdateManyMutationInput = {},
    metadata: Record<string, unknown> = {},
  ): Promise<Campaign> {
    assertTransition(campaign.status, to);
    const result = await this.prisma.campaign.updateMany({
      where: { id: campaign.id, organizationId: campaign.organizationId, status: campaign.status },
      data: { ...data, status: to, ...this.timestampData(to) },
    });
    if (result.count === 0) {
      throw new InvalidStateDomainError('Campaign status changed concurrently, please retry', {
        expected: campaign.status,
      });
    }
    await this.recordAudit(principal, campaign, action, { from: campaign.status, to, ...metadata });
    return this.campaigns.findOrThrow(campaign.organizationId, campaign.id);
  }

  private timestampData(to: CampaignStatus): Prisma.CampaignUpdateManyMutationInput {
    const field = timestampFieldFor(to);
    return field ? { [field]: new Date() } : {};
  }

  private recordAudit(
    principal: AuthPrincipal,
    campaign: Campaign,
    action: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.recordFor(principal, {
      organizationId: campaign.organizationId,
      action: `campaign.${action}`,
      resourceType: 'campaign',
      resourceId: campaign.id,
      metadata,
    });
  }

  // Business rules that must hold before a campaign may be scheduled or started.
  private assertRunnable(
    campaign: CampaignWithRefs,
    options: { ignoreApproval?: boolean } = {},
  ): void {
    if (isTerminal(campaign.status)) {
      throw new InvalidStateDomainError('Campaign is finished', { status: campaign.status });
    }
    if (!options.ignoreApproval && campaign.requiresApproval && !campaign.approvedAt) {
      throw new InvalidStateDomainError('Campaign requires approval before it can run');
    }
    if (campaign.channel.status !== 'CONNECTED' || campaign.channel.deletedAt) {
      throw new ValidationDomainError('Campaign channel is not connected', {
        channelId: campaign.channelId,
      });
    }
    if (campaign.channel.provider === 'META_CLOUD' && !campaign.template) {
      throw new ValidationDomainError('META_CLOUD campaigns require an approved template');
    }
    if (campaign.template && campaign.template.status !== 'APPROVED') {
      throw new ValidationDomainError('Campaign template is not approved', {
        templateId: campaign.template.id,
        status: campaign.template.status,
      });
    }
  }

  private async allowsSelfApproval(organizationId: string): Promise<boolean> {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    const settings = (organization?.settings ?? {}) as Record<string, unknown>;
    return settings.allowSelfApproval === true;
  }
}
