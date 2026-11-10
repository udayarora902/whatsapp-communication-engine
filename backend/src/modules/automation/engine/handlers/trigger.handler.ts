import { Injectable } from '@nestjs/common';
import { HandlerContext, HandlerResult, NodeHandler } from '../node-handler.interface';

// The trigger node is the entry point. Filters were already applied when the execution was
// started, so the step only records the triggering event and moves on.
@Injectable()
export class TriggerHandler implements NodeHandler {
  readonly type = 'trigger' as const;

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const event = ctx.execution.triggerEvent as { name?: string };
    return { output: { event: event.name ?? ctx.node.config.type } };
  }
}
