import { Injectable } from '@nestjs/common';
import { CampaignRecipient, CampaignVariant, Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { CampaignWithRefs } from '../campaigns.service';
import { CampaignAudienceService } from '../campaign-audience.service';
import { CampaignMessageService } from '../campaign-message.service';
import { RenderedVariables, VariableMapping } from '../campaign-rendering';
import { variantMapping } from './campaign-ab-config.service';
import { isHoldoutReleased, readAbConfig } from './campaign-ab.types';

export interface SendContent {
  campaign: CampaignWithRefs;
  mediaUrl: string | null;
}

export interface RecipientSendPlan extends SendContent {
  variables: RenderedVariables;
  variantKey: string | null;
}

// Everything a batch needs to send its recipients: which rows it may touch and, per recipient, the
// content to send. Plain campaigns use the campaign itself; A/B campaigns send each test recipient
// its variant and the holdout the winner, rendered at send time because the winner was unknown
// when the rows were created.
export interface BatchSendContext {
  recipientFilter: Prisma.CampaignRecipientWhereInput;
  plan(recipients: CampaignRecipient[]): Promise<Map<string, RecipientSendPlan>>;
}

@Injectable()
export class CampaignVariantContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly messages: CampaignMessageService,
    private readonly audience: CampaignAudienceService,
  ) {}

  async prepare(campaign: CampaignWithRefs): Promise<BatchSendContext> {
    const base: SendContent = {
      campaign,
      mediaUrl: await this.messages.resolveMediaUrl(campaign),
    };
    const config = readAbConfig(campaign.abTest);
    const variants = config
      ? await this.prisma.campaignVariant.findMany({ where: { campaignId: campaign.id } })
      : [];
    if (!config || variants.length === 0) {
      return {
        recipientFilter: {},
        plan: async (recipients) =>
          new Map(recipients.map((r) => [r.id, { ...base, ...this.stored(r) }])),
      };
    }
    const contents = await this.variantContents(campaign, variants);
    const winner = variants.find((v) => v.isWinner) ?? null;
    const released = isHoldoutReleased(config);
    return {
      recipientFilter: released && winner ? {} : { variantKey: { not: null } },
      plan: async (recipients) => {
        const out = new Map<string, RecipientSendPlan>();
        const holdout = recipients.filter((r) => r.variantKey === null);
        const winnerContent = winner ? contents.get(winner.key) : undefined;
        const rendered =
          winnerContent && holdout.length > 0
            ? await this.renderHoldout(campaign.organizationId, winnerContent, holdout)
            : new Map<string, RenderedVariables>();
        for (const recipient of recipients) {
          if (recipient.variantKey === null) {
            if (winner && winnerContent) {
              out.set(recipient.id, {
                ...winnerContent,
                variables: rendered.get(recipient.contactId) ?? {},
                variantKey: winner.key,
              });
            }
            continue;
          }
          const content = contents.get(recipient.variantKey) ?? base;
          out.set(recipient.id, { ...content, ...this.stored(recipient) });
        }
        return out;
      },
    };
  }

  private stored(recipient: CampaignRecipient) {
    return {
      variables: (recipient.variables ?? {}) as RenderedVariables,
      variantKey: recipient.variantKey,
    };
  }

  // Each variant is expressed as a campaign view so the existing rendering and media code is reused
  // unchanged. Missing variant fields inherit from the campaign.
  private async variantContents(
    campaign: CampaignWithRefs,
    variants: CampaignVariant[],
  ): Promise<Map<string, SendContent>> {
    const templateIds = variants.map((v) => v.templateId).filter((id): id is string => !!id);
    const templates = templateIds.length
      ? await this.prisma.messageTemplate.findMany({
          where: { id: { in: templateIds }, organizationId: campaign.organizationId },
        })
      : [];
    const templatesById = new Map(templates.map((t) => [t.id, t]));
    const out = new Map<string, SendContent>();
    for (const variant of variants) {
      const template = variant.templateId
        ? (templatesById.get(variant.templateId) ?? campaign.template)
        : campaign.template;
      const view: CampaignWithRefs = {
        ...campaign,
        template,
        templateId: template?.id ?? null,
        variableMapping: (variantMapping(variant.variableMapping) ??
          campaign.variableMapping) as Prisma.JsonValue,
        mediaKey: variant.mediaKey ?? campaign.mediaKey,
      };
      out.set(variant.key, { campaign: view, mediaUrl: await this.messages.resolveMediaUrl(view) });
    }
    return out;
  }

  private async renderHoldout(
    organizationId: string,
    content: SendContent,
    recipients: CampaignRecipient[],
  ): Promise<Map<string, RenderedVariables>> {
    const contacts = await this.audience.loadContacts(
      organizationId,
      recipients.map((r) => r.contactId),
    );
    const mapping = (content.campaign.variableMapping ?? {}) as VariableMapping;
    return new Map(contacts.map((c) => [c.id, this.audience.renderForContact(mapping, c)]));
  }
}
