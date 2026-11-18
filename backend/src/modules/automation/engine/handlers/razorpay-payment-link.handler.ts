import { Injectable } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import { CommerceActionsService } from '../../../integrations/commerce-actions.service';
import { RazorpayPaymentLinkConfig } from '../../definition/commerce-node.types';
import {
  HandlerContext,
  HandlerResult,
  NodeHandler,
  TerminalStepError,
} from '../node-handler.interface';
import { renderString } from '../render';
import {
  eventIntegrationId,
  resolveIntegrationId,
  resolveOrderId,
  runIntegrationCall,
} from './commerce-handler.utils';

const DEFAULT_AMOUNT = '{{event.payload.amount}}';
const DEFAULT_CURRENCY = '{{event.payload.currency}}';

export function discountedAmount(amount: number, discountPercent = 0): number {
  return Math.round(amount * (1 - discountPercent / 100) * 100) / 100;
}

// Creates a Razorpay payment link for the order (COD to prepaid). The Shopify integration and
// order id travel in the link notes so the payment_link.paid webhook can tag the right order.
@Injectable()
export class RazorpayPaymentLinkHandler implements NodeHandler {
  readonly type = 'razorpay_payment_link' as const;

  constructor(private readonly actions: CommerceActionsService) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as RazorpayPaymentLinkConfig;
    const orderId = resolveOrderId(ctx, config.orderId);
    const baseAmount = Number(renderString(config.amount ?? DEFAULT_AMOUNT, ctx.evaluation));
    if (!Number.isFinite(baseAmount) || baseAmount <= 0) {
      throw new TerminalStepError(
        'Payment link amount must be a positive number',
        'INVALID_AMOUNT',
      );
    }
    const amount = discountedAmount(baseAmount, config.discountPercent);
    const currency =
      renderString(config.currency ?? DEFAULT_CURRENCY, ctx.evaluation)
        .trim()
        .toUpperCase() || 'INR';
    const contact = ctx.contact;
    const notes: Record<string, string> = { orderId, executionId: ctx.execution.id };
    const shopifyIntegrationId = eventIntegrationId(ctx, IntegrationProvider.SHOPIFY);
    if (shopifyIntegrationId) notes.shopifyIntegrationId = shopifyIntegrationId;
    if (contact) notes.contactId = contact.id;
    const link = await runIntegrationCall(() =>
      this.actions.createPaymentLink(
        ctx.execution.organizationId,
        resolveIntegrationId(ctx, config.integrationId, IntegrationProvider.RAZORPAY),
        {
          amount,
          currency,
          referenceId: orderId,
          description: config.description
            ? renderString(config.description, ctx.evaluation)
            : undefined,
          customer: {
            name: contact?.fullName ?? contact?.firstName ?? undefined,
            contact: contact?.phoneE164 ?? undefined,
            email: contact?.email ?? undefined,
          },
          callbackUrl: config.callbackUrl,
          expiresInHours: config.expiresInHours,
          notes,
        },
      ),
    );
    const saved = {
      id: link.id,
      shortUrl: link.shortUrl,
      amount: link.amount,
      currency: link.currency,
      originalAmount: baseAmount,
      expireBy: link.expireBy,
    };
    return { output: saved, contextPatch: { [config.saveAs]: saved } };
  }
}
