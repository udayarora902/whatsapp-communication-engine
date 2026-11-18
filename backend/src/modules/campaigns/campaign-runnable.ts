import { InvalidStateDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { CampaignWithRefs } from './campaigns.service';
import { isTerminal } from './campaign-state-machine';

// Business rules that must hold before a campaign may be scheduled or started.
export function assertRunnable(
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
  const isAb = !!campaign.abTest && (campaign.abTest as { enabled?: unknown }).enabled === true;
  if (campaign.channel.provider === 'META_CLOUD' && !campaign.template && !isAb) {
    throw new ValidationDomainError('META_CLOUD campaigns require an approved template');
  }
  if (campaign.template && campaign.template.status !== 'APPROVED') {
    throw new ValidationDomainError('Campaign template is not approved', {
      templateId: campaign.template.id,
      status: campaign.template.status,
    });
  }
}
