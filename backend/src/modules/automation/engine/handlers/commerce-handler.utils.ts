import { IntegrationProvider } from '@prisma/client';
import { DomainError } from '../../../../common/errors/domain.errors';
import { IntegrationRetryableError } from '../../../integrations/integrations.errors';
import { HandlerContext, RetryableStepError, TerminalStepError } from '../node-handler.interface';
import { renderString } from '../render';

const DEFAULT_ORDER_ID = '{{event.payload.orderId}}';

// The trigger event's integration only counts when it is the provider the node acts on; an
// order.prepaid_converted event, for example, names the Razorpay integration.
export function eventIntegrationId(
  ctx: HandlerContext,
  provider: IntegrationProvider,
): string | null {
  const payload = (ctx.execution.triggerEvent.payload ?? {}) as Record<string, unknown>;
  return payload.provider === provider && typeof payload.integrationId === 'string'
    ? payload.integrationId
    : null;
}

export function resolveIntegrationId(
  ctx: HandlerContext,
  configured: string | undefined,
  provider: IntegrationProvider,
): string | null {
  return configured ?? eventIntegrationId(ctx, provider);
}

export function resolveOrderId(ctx: HandlerContext, template: string | undefined): string {
  const orderId = renderString(template ?? DEFAULT_ORDER_ID, ctx.evaluation).trim();
  if (!orderId) {
    throw new TerminalStepError('No order id is available for this step', 'ORDER_REQUIRED');
  }
  return orderId;
}

// Integration failures become step errors the engine understands: transient ones are retried
// through BullMQ, domain errors (credentials, rejected requests, missing store) end the step.
export function toStepError(error: unknown): unknown {
  if (error instanceof IntegrationRetryableError) {
    return new RetryableStepError(error.message, 'INTEGRATION_UNAVAILABLE');
  }
  if (error instanceof DomainError) {
    return new TerminalStepError(error.message, error.code);
  }
  return error;
}

export async function runIntegrationCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw toStepError(error);
  }
}
