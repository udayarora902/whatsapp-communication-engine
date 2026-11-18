import { Injectable } from '@nestjs/common';
import {
  WAIT_FOR_REPLY_TIMEOUT_EDGE,
  WaitForReplyConfig,
} from '../../definition/commerce-node.types';
import { HandlerContext, HandlerResult, NodeHandler } from '../node-handler.interface';
import { renderString } from '../render';

// Parks the execution until the contact taps one of the configured replies. Reply ids may be
// templates (for example "confirm_{{event.payload.orderId}}") and are rendered once here.
@Injectable()
export class WaitForReplyHandler implements NodeHandler {
  readonly type = 'wait_for_reply' as const;

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as WaitForReplyConfig;
    const timeoutAt = new Date(Date.now() + config.timeoutSeconds * 1000);
    const replyIds = config.replyIds.map((id) => renderString(id, ctx.evaluation));
    const lastMessageId = ctx.execution.context.lastMessageId;
    const contextMessageId =
      config.matchRepliedMessage !== false && typeof lastMessageId === 'string'
        ? lastMessageId
        : null;
    return {
      output: { replyIds, timeoutAt: timeoutAt.toISOString(), contextMessageId },
      // A reply from an earlier wait must not leak into the branch that follows this one.
      contextPatch: { reply: null },
      wait: {
        kind: 'event',
        untilEvent: 'message.received',
        timeoutAt,
        replyIds,
        contextMessageId,
        timeoutEdge: WAIT_FOR_REPLY_TIMEOUT_EDGE,
      },
    };
  }
}
