import { Injectable } from '@nestjs/common';
import { IntegrationProvider, Prisma } from '@prisma/client';
import { PrismaService } from '../../../../infra/prisma/prisma.service';
import { CommerceActionsService } from '../../../integrations/commerce-actions.service';
import {
  ShopifyAddNoteConfig,
  ShopifyCancelOrderConfig,
  ShopifyTagOrderConfig,
} from '../../definition/commerce-node.types';
import { CANCELLED_BY_FLOW_KEY } from '../../triggers/order-cancellation.service';
import { HandlerContext, HandlerResult, NodeHandler } from '../node-handler.interface';
import { renderString } from '../render';
import { resolveIntegrationId, resolveOrderId, runIntegrationCall } from './commerce-handler.utils';

const SHOPIFY = IntegrationProvider.SHOPIFY;

function renderTags(ctx: HandlerContext, tags: string[]): string[] {
  return tags.map((tag) => renderString(tag, ctx.evaluation).trim()).filter((t) => t.length > 0);
}

@Injectable()
export class ShopifyTagOrderHandler implements NodeHandler {
  readonly type = 'shopify_tag_order' as const;

  constructor(private readonly actions: CommerceActionsService) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as ShopifyTagOrderConfig;
    const orderId = resolveOrderId(ctx, config.orderId);
    const tags = renderTags(ctx, config.tags);
    await runIntegrationCall(() =>
      this.actions.addOrderTags(
        ctx.execution.organizationId,
        resolveIntegrationId(ctx, config.integrationId, SHOPIFY),
        orderId,
        tags,
      ),
    );
    return { output: { orderId, tags } };
  }
}

@Injectable()
export class ShopifyCancelOrderHandler implements NodeHandler {
  readonly type = 'shopify_cancel_order' as const;

  constructor(
    private readonly actions: CommerceActionsService,
    private readonly prisma: PrismaService,
  ) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as ShopifyCancelOrderConfig;
    const orderId = resolveOrderId(ctx, config.orderId);
    const integrationId = resolveIntegrationId(ctx, config.integrationId, SHOPIFY);
    const organizationId = ctx.execution.organizationId;
    // Shopify echoes the cancellation back as an orders/cancelled webhook, which stops order
    // flows. The marker is persisted before the call so this flow is not stopped by its own echo.
    const marker = { [CANCELLED_BY_FLOW_KEY]: orderId };
    await this.prisma.workflowExecution.updateMany({
      where: { id: ctx.execution.id, organizationId },
      data: { context: { ...ctx.execution.context, ...marker } as Prisma.InputJsonObject },
    });
    const result = await runIntegrationCall(() =>
      this.actions.cancelOrder(organizationId, integrationId, orderId, config.reason ?? 'customer'),
    );
    const tags = renderTags(ctx, config.tags ?? []);
    if (tags.length > 0) {
      await runIntegrationCall(() =>
        this.actions.addOrderTags(organizationId, integrationId, orderId, tags),
      );
    }
    return {
      output: { orderId, alreadyCancelled: result.alreadyCancelled, tags },
      contextPatch: marker,
    };
  }
}

@Injectable()
export class ShopifyAddNoteHandler implements NodeHandler {
  readonly type = 'shopify_add_note' as const;

  constructor(private readonly actions: CommerceActionsService) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as ShopifyAddNoteConfig;
    const orderId = resolveOrderId(ctx, config.orderId);
    const note = renderString(config.note, ctx.evaluation).trim();
    await runIntegrationCall(() =>
      this.actions.markOrderNote(
        ctx.execution.organizationId,
        resolveIntegrationId(ctx, config.integrationId, SHOPIFY),
        orderId,
        note,
      ),
    );
    return { output: { orderId, note } };
  }
}
