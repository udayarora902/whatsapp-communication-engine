import { Injectable } from '@nestjs/common';
import { Campaign, Channel, Prisma } from '@prisma/client';
import { ValidationDomainError } from '../../../common/errors/domain.errors';
import { PrismaService, TransactionClient } from '../../../infra/prisma/prisma.service';
import { VariableMapping } from '../campaign-rendering';
import { CampaignRefsService } from '../campaign-refs.service';
import { AbTestDto } from '../dto/ab-test.dto';
import { AbTestConfig, readAbConfig } from './campaign-ab.types';

export interface PreparedAbTest {
  config: AbTestConfig;
  variants: Array<Omit<Prisma.CampaignVariantCreateManyInput, 'campaignId'>>;
}

export interface AssignmentPlan {
  testAudiencePercent: number;
  variants: Array<{ key: string; weight: number; variableMapping: VariableMapping | null }>;
}

// Returns the variant mapping, or null when the variant inherits the campaign mapping.
export function variantMapping(raw: unknown): VariableMapping | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  return Object.keys(raw).length > 0 ? (raw as VariableMapping) : null;
}

// Validates A/B settings against the campaign channel and persists them: the scalar settings in
// Campaign.abTest and one campaign_variants row per variant.
@Injectable()
export class CampaignAbConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly refs: CampaignRefsService,
  ) {}

  // Null means "no A/B test" (absent or disabled).
  async prepare(
    organizationId: string,
    channel: Pick<Channel, 'id' | 'provider'>,
    campaignTemplateId: string | null | undefined,
    dto: AbTestDto | undefined,
  ): Promise<PreparedAbTest | null> {
    if (!dto || !dto.enabled) {
      return null;
    }
    const variants = dto.variants ?? [];
    const keys = variants.map((v) => v.key);
    if (new Set(keys).size !== keys.length) {
      throw new ValidationDomainError('A/B variant keys must be unique', { keys });
    }
    const totalWeight = variants.reduce((sum, v) => sum + v.weight, 0);
    if (totalWeight !== 100) {
      throw new ValidationDomainError('A/B variant weights must sum to 100', { totalWeight });
    }
    for (const variant of variants) {
      if (variant.templateId) {
        await this.refs.assertTemplate(organizationId, channel.id, variant.templateId);
      } else if (!campaignTemplateId && channel.provider !== 'MOCK') {
        throw new ValidationDomainError('Every A/B variant needs an approved template', {
          variantKey: variant.key,
        });
      }
    }
    return {
      config: {
        enabled: true,
        testAudiencePercent: dto.testAudiencePercent as number,
        winnerMetric: dto.winnerMetric as AbTestConfig['winnerMetric'],
        decideAfterMinutes: dto.decideAfterMinutes as number,
        autoSendWinner: dto.autoSendWinner ?? true,
      },
      variants: [...variants]
        .sort((a, b) => a.key.localeCompare(b.key))
        .map((v) => ({
          key: v.key,
          name: v.name,
          templateId: v.templateId ?? null,
          variableMapping: (v.variableMapping ?? {}) as Prisma.InputJsonObject,
          mediaKey: v.mediaKey ?? null,
          weight: v.weight,
        })),
    };
  }

  // Replaces the variants of a campaign. Runs inside the caller's transaction so the campaign row
  // and its variants never disagree.
  async replaceVariants(
    tx: TransactionClient,
    campaignId: string,
    prepared: PreparedAbTest | null,
  ): Promise<void> {
    await tx.campaignVariant.deleteMany({ where: { campaignId } });
    if (prepared && prepared.variants.length > 0) {
      await tx.campaignVariant.createMany({
        data: prepared.variants.map((v) => ({ ...v, campaignId })),
      });
    }
  }

  // Variant templates belong to one channel, so moving the campaign needs fresh A/B settings.
  async assertChannelChangeAllowed(campaign: Campaign, nextChannelId: string): Promise<void> {
    if (nextChannelId === campaign.channelId || !readAbConfig(campaign.abTest)) {
      return;
    }
    const withTemplates = await this.prisma.campaignVariant.count({
      where: { campaignId: campaign.id, templateId: { not: null } },
    });
    if (withTemplates > 0) {
      throw new ValidationDomainError('Send abTest again when changing the channel of an A/B test');
    }
  }

  async loadAssignmentPlan(campaign: Campaign): Promise<AssignmentPlan | null> {
    const config = readAbConfig(campaign.abTest);
    if (!config) {
      return null;
    }
    const variants = await this.prisma.campaignVariant.findMany({
      where: { campaignId: campaign.id, campaign: { organizationId: campaign.organizationId } },
      orderBy: { key: 'asc' },
    });
    if (variants.length === 0) {
      return null;
    }
    return {
      testAudiencePercent: config.testAudiencePercent,
      variants: variants.map((v) => ({
        key: v.key,
        weight: v.weight,
        variableMapping: variantMapping(v.variableMapping),
      })),
    };
  }
}
