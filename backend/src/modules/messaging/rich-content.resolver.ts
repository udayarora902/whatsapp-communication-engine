import { HttpStatus, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Channel, Conversation, FlowStatus } from '@prisma/client';
import { DomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RichContent } from '../channels/providers/outbound-payload.types';
import { CatalogLookupPort } from '../catalog/catalog.contracts';
import { CatalogService } from '../catalog/catalog.service';
import { FlowLinkService } from '../whatsapp-flows/core/flow-link.service';
import { SendMessageInput } from './messaging.contracts';
import { richContentFromInput } from './rich-content';
import { validateRichContent } from './rich-content.validator';

export interface PreparedRichContent {
  content: RichContent;
  // Internal references kept next to the provider payload for audit and response correlation.
  refs: { flowRowId?: string; catalogRowId?: string; targetMessageId?: string };
}

function unprocessable(code: string, message: string, details?: Record<string, unknown>) {
  return new DomainError(code, message, HttpStatus.UNPROCESSABLE_ENTITY, details);
}

// Turns the structured rich fields of a send request into a provider ready content object: fills
// flow defaults, checks Meta limits and swaps internal ids for provider ids.
@Injectable()
export class RichContentResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flows: FlowLinkService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async prepare(
    input: SendMessageInput,
    channel: Channel,
    conversation: Conversation,
  ): Promise<PreparedRichContent> {
    const content = richContentFromInput(input);
    if (!content) {
      throw new ValidationDomainError(`Message of type ${input.type} is missing its content`);
    }
    const refs: PreparedRichContent['refs'] = {};
    if (content.kind === 'flow') {
      const target = await this.flows.resolveForSend(
        input.organizationId,
        channel.id,
        content.flowId,
      );
      refs.flowRowId = target.rowId;
      content.flowId = target.metaFlowId;
      content.flowToken = content.flowToken || this.flows.newToken(target.rowId);
      content.mode = target.status === FlowStatus.DRAFT ? 'draft' : 'published';
      if (content.flowAction === 'navigate' && !content.screen) {
        content.screen = target.firstScreen;
      }
    }
    const errors = validateRichContent(content);
    if (errors.length > 0) {
      throw unprocessable('RICH_MESSAGE_INVALID', 'The message exceeds WhatsApp limits', {
        type: input.type,
        errors,
      });
    }
    if (content.kind === 'product' || content.kind === 'product_list') {
      refs.catalogRowId = content.catalogId;
      const retailerIds =
        content.kind === 'product'
          ? [content.productRetailerId]
          : content.sections.flatMap((s) => s.productRetailerIds);
      content.catalogId = await this.metaCatalogId(
        input.organizationId,
        content.catalogId,
        retailerIds,
      );
    }
    if (content.kind === 'reaction') {
      refs.targetMessageId = content.messageId;
      content.messageId = await this.reactionTarget(
        input.organizationId,
        conversation,
        content.messageId,
      );
    }
    return { content, refs };
  }

  private catalogs(): CatalogLookupPort {
    try {
      return this.moduleRef.get(CatalogService, { strict: false });
    } catch {
      throw unprocessable('CATALOG_UNAVAILABLE', 'Product catalogs are not available here');
    }
  }

  // The catalog module is resolved lazily so messaging does not import it, which keeps the module
  // graph acyclic if the catalog domain ever depends on messaging.
  private async metaCatalogId(
    organizationId: string,
    catalogId: string,
    retailerIds: string[],
  ): Promise<string> {
    const catalog = await this.catalogs().getForMessaging(organizationId, catalogId, retailerIds);
    if (!catalog.metaCatalogId) {
      throw unprocessable('CATALOG_NOT_SYNCED', 'The catalog is not connected to Meta yet', {
        catalogId,
      });
    }
    const known = new Set(catalog.products.map((p) => p.retailerId));
    const missing = Array.from(new Set(retailerIds)).filter((id) => !known.has(id));
    if (missing.length > 0) {
      throw unprocessable('PRODUCTS_NOT_FOUND', 'Some products are not in the catalog', {
        catalogId,
        missing,
      });
    }
    return catalog.metaCatalogId;
  }

  private async reactionTarget(
    organizationId: string,
    conversation: Conversation,
    messageId: string,
  ): Promise<string> {
    const target = await this.prisma.message.findFirst({
      where: {
        id: messageId,
        organizationId,
        channelId: conversation.channelId,
        contactId: conversation.contactId,
      },
      select: { providerMessageId: true },
    });
    if (!target) {
      throw unprocessable('REACTION_TARGET_NOT_FOUND', 'The message to react to was not found', {
        messageId,
      });
    }
    if (!target.providerMessageId) {
      throw unprocessable('REACTION_TARGET_NOT_SENT', 'The message has not reached WhatsApp yet', {
        messageId,
      });
    }
    return target.providerMessageId;
  }
}
