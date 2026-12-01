import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ActorType, Contact } from '@prisma/client';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { normalizePhone } from '../../common/utils/phone';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { StorageService } from '../../infra/storage/storage.service';
import { AuditService } from '../audit/audit.service';
import { SendMessageInput } from '../messaging/messaging.contracts';
import { MessagingService } from '../messaging/messaging.service';
import { CampaignAudience } from './campaigns.contracts';
import { CampaignWithRefs, CampaignsService } from './campaigns.service';
import { CampaignAudienceService } from './campaign-audience.service';
import {
  RenderedVariables,
  VariableMapping,
  buildTemplateComponents,
  buildTextBody,
  renderBodyPreview,
  renderVariables,
  templateHasMediaHeader,
} from './campaign-rendering';
import { carouselHeaderKeys } from './campaign-carousel';
import { PreviewCampaignDto, TestSendCampaignDto } from './dto/campaign-actions.dto';

const MEDIA_URL_TTL_SECONDS = 24 * 60 * 60;

export interface ResolvedCampaignMedia {
  mediaUrl: string | null;
  cardMediaUrls: Record<number, string>;
}

export interface RecipientLike {
  contactId?: string;
  phoneE164: string;
  variables: RenderedVariables;
}

@Injectable()
export class CampaignMessageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly messaging: MessagingService,
    private readonly campaigns: CampaignsService,
    private readonly audience: CampaignAudienceService,
    private readonly storage: StorageService,
  ) {}

  // Builds the MessagingService input for one recipient. Template campaigns send TEMPLATE
  // messages; MOCK channels without a template fall back to TEXT so local testing works.
  buildSendInput(
    campaign: CampaignWithRefs,
    recipient: RecipientLike,
    options: {
      idempotencyKey: string;
      senderType: ActorType;
      senderUserId?: string;
      mediaUrl?: string | null;
      cardMediaUrls?: Record<number, string>;
    },
  ): SendMessageInput {
    const mapping = (campaign.variableMapping ?? {}) as VariableMapping;
    const base: SendMessageInput = {
      organizationId: campaign.organizationId,
      channelId: campaign.channelId,
      contactId: recipient.contactId,
      phoneE164: recipient.phoneE164,
      type: 'TEXT',
      idempotencyKey: options.idempotencyKey,
      campaignId: campaign.id,
      senderType: options.senderType,
      senderUserId: options.senderUserId,
      skipConsentCheck: false,
    };
    if (campaign.template) {
      return {
        ...base,
        type: 'TEMPLATE',
        template: {
          name: campaign.template.name,
          language: campaign.template.language,
          components: buildTemplateComponents({
            components: campaign.template.components,
            variables: campaign.template.variables,
            rendered: recipient.variables,
            mapping,
            mediaUrl: options.mediaUrl,
            cardMediaUrls: options.cardMediaUrls,
          }),
        },
      };
    }
    if (campaign.channel.provider !== 'MOCK') {
      throw new ValidationDomainError('Campaign requires a template on this channel');
    }
    return { ...base, type: 'TEXT', text: buildTextBody(recipient.variables) };
  }

  // Providers fetch header media by URL, so tenant scoped storage keys (the campaign header and
  // the carousel card headers) are turned into signed links once per batch. The long expiry
  // covers queue backlog and provider retries.
  async resolveMedia(campaign: CampaignWithRefs): Promise<ResolvedCampaignMedia> {
    const template = campaign.template;
    if (!template) {
      return { mediaUrl: null, cardMediaUrls: {} };
    }
    let mediaUrl: string | null = null;
    if (campaign.mediaKey && templateHasMediaHeader(template.components)) {
      mediaUrl = await this.sign(campaign.organizationId, campaign.mediaKey);
    }
    const mapping = (campaign.variableMapping ?? {}) as Record<string, unknown>;
    const cardMediaUrls: Record<number, string> = {};
    for (const [card, key] of carouselHeaderKeys(template.components, mapping)) {
      cardMediaUrls[card] = await this.sign(campaign.organizationId, key);
    }
    return { mediaUrl, cardMediaUrls };
  }

  private sign(organizationId: string, key: string): Promise<string> {
    this.storage.assertTenantKey(organizationId, key);
    return this.storage.getSignedUrl(key, MEDIA_URL_TTL_SECONDS);
  }

  async preview(organizationId: string, id: string, dto: PreviewCampaignDto) {
    const campaign = await this.campaigns.findWithRefsOrThrow(organizationId, id);
    const audience = campaign.audience as CampaignAudience;
    const estimate = await this.audience.estimate(organizationId, audience);
    const sampleIds = dto.contactId
      ? [dto.contactId]
      : await this.audience.sampleContactIds(organizationId, audience, dto.sampleSize ?? 1);
    const contacts = await this.audience.loadContacts(organizationId, sampleIds);
    const mapping = (campaign.variableMapping ?? {}) as VariableMapping;
    const samples = contacts.map((contact) => {
      const variables = this.audience.renderForContact(mapping, contact);
      return {
        contactId: contact.id,
        phoneE164: contact.phoneE164,
        variables,
        body: campaign.template
          ? renderBodyPreview(
              campaign.template.components,
              campaign.template.variables,
              variables,
              mapping,
            )
          : buildTextBody(variables),
      };
    });
    return { ...estimate, samples };
  }

  async testSend(
    organizationId: string,
    principal: AuthPrincipal,
    id: string,
    dto: TestSendCampaignDto,
  ) {
    if (!dto.contactId && !dto.phoneE164) {
      throw new ValidationDomainError('Provide contactId or phoneE164');
    }
    const campaign = await this.campaigns.findWithRefsOrThrow(organizationId, id);
    const mapping = (campaign.variableMapping ?? {}) as VariableMapping;
    const contact = await this.resolveContact(organizationId, dto);
    const phoneE164 = contact?.phoneE164 ?? normalizePhone(dto.phoneE164 as string);
    const variables = contact
      ? this.audience.renderForContact(mapping, contact)
      : renderVariables(mapping, { customer: { phone_e164: phoneE164 } });
    const input = this.buildSendInput(
      campaign,
      { contactId: contact?.id, phoneE164, variables },
      {
        idempotencyKey: `campaign-test:${campaign.id}:${randomUUID()}`,
        senderType: principal.actorType,
        senderUserId: principal.userId,
        ...(await this.resolveMedia(campaign)),
      },
    );
    const message = await this.messaging.enqueue(input);
    await this.audit.recordFor(principal, {
      action: 'campaign.test_sent',
      resourceType: 'campaign',
      resourceId: campaign.id,
      metadata: { messageId: message.id, contactId: contact?.id },
    });
    return { messageId: message.id, status: message.status, variables };
  }

  private async resolveContact(
    organizationId: string,
    dto: TestSendCampaignDto,
  ): Promise<Contact | null> {
    if (dto.contactId) {
      const contact = await this.prisma.contact.findFirst({
        where: { id: dto.contactId, organizationId, deletedAt: null },
      });
      if (!contact) {
        throw new NotFoundDomainError('Contact', dto.contactId);
      }
      return contact;
    }
    const phoneE164 = normalizePhone(dto.phoneE164 as string);
    return this.prisma.contact.findFirst({ where: { organizationId, phoneE164, deletedAt: null } });
  }
}
