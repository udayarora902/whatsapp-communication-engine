import { Injectable } from '@nestjs/common';
import { Campaign, CampaignStatus } from '@prisma/client';
import { InvalidStateDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { engagementRules } from '../segments/rules/segment-engagement';
import { EngagementOperator } from '../segments/rules/segment-rule.types';
import { CampaignAudience } from './campaigns.contracts';
import { CampaignsService } from './campaigns.service';
import { CampaignAudienceService } from './campaign-audience.service';
import { RetargetCampaignDto } from './dto/retarget.dto';

// Campaigns in these statuses never produced recipients, so there is nobody to retarget.
const NOT_SENT: readonly CampaignStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'QUEUING'];

export function retargetAudience(
  sourceCampaignId: string,
  operator: EngagementOperator,
): CampaignAudience {
  return { rules: engagementRules(operator, { campaignId: sourceCampaignId }) };
}

// Follow up campaigns built from how contacts engaged with an earlier campaign. The audience is a
// campaign_engagement rule, so it is evaluated when the follow up starts and the usual opt out and
// suppression exclusions of audience resolution apply.
@Injectable()
export class CampaignRetargetService {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly audience: CampaignAudienceService,
  ) {}

  async create(
    organizationId: string,
    principal: AuthPrincipal,
    sourceId: string,
    dto: RetargetCampaignDto,
  ) {
    const source = await this.sentSource(organizationId, sourceId);
    return this.campaigns.create(
      organizationId,
      principal,
      {
        name: dto.name,
        channelId: source.channelId,
        templateId: dto.templateId,
        variableMapping: dto.variableMapping,
        scheduledAt: dto.scheduledAt,
        audience: { rules: engagementRules(dto.audience, { campaignId: source.id }) },
        throttlePerSecond: source.throttlePerSecond,
        batchSize: source.batchSize,
        trackLinks: source.trackLinks,
      },
      { sourceCampaignId: source.id },
    );
  }

  async preview(organizationId: string, sourceId: string, operator: EngagementOperator) {
    const source = await this.sentSource(organizationId, sourceId);
    const estimate = await this.audience.estimate(
      organizationId,
      retargetAudience(source.id, operator),
    );
    return {
      sourceCampaignId: source.id,
      audience: operator,
      count: estimate.estimatedRecipients,
      capped: estimate.capped,
    };
  }

  private async sentSource(organizationId: string, id: string): Promise<Campaign> {
    const source = await this.campaigns.findOrThrow(organizationId, id);
    if (NOT_SENT.includes(source.status)) {
      throw new InvalidStateDomainError('Only campaigns that have sent can be retargeted', {
        status: source.status,
      });
    }
    return source;
  }
}
