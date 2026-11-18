import { Injectable } from '@nestjs/common';
import { Channel, MessageTemplate } from '@prisma/client';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CampaignAudience } from './campaigns.contracts';

// Tenant scoped checks of the records a campaign points at: channel, templates and audience.
@Injectable()
export class CampaignRefsService {
  constructor(private readonly prisma: PrismaService) {}

  async assertChannel(organizationId: string, channelId: string): Promise<Channel> {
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

  async assertTemplate(
    organizationId: string,
    channelId: string,
    templateId: string,
  ): Promise<MessageTemplate> {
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

  async normalizeAudience(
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
