import { Injectable } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import { CommerceActionsService } from '../../../integrations/commerce-actions.service';
import { ShopifyCreateDiscountConfig } from '../../definition/commerce-node.types';
import { HandlerContext, HandlerResult, NodeHandler } from '../node-handler.interface';
import { renderString } from '../render';
import { resolveIntegrationId, runIntegrationCall } from './commerce-handler.utils';

// Creates a single use code and stores { code, endsAt, id } under config.saveAs so later nodes
// can send it, for example with {{context.discount.code}}.
@Injectable()
export class ShopifyCreateDiscountHandler implements NodeHandler {
  readonly type = 'shopify_create_discount' as const;

  constructor(private readonly actions: CommerceActionsService) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as ShopifyCreateDiscountConfig;
    const discount = await runIntegrationCall(() =>
      this.actions.createDiscountCode(
        ctx.execution.organizationId,
        resolveIntegrationId(ctx, config.integrationId, IntegrationProvider.SHOPIFY),
        {
          title: renderString(config.title, ctx.evaluation).slice(0, 255),
          percentage: config.percentage,
          fixedAmount: config.fixedAmount,
          usageLimit: 1,
          expiresInHours: config.expiresInHours,
          prefix: config.prefix,
        },
      ),
    );
    const saved = { code: discount.code, endsAt: discount.endsAt, id: discount.id };
    return { output: saved, contextPatch: { [config.saveAs]: saved } };
  }
}
