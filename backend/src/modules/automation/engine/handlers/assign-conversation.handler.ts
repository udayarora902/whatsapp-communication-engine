import { Injectable } from '@nestjs/common';
import { ConversationsService } from '../../../inbox/conversations.service';
import { AssignConversationConfig } from '../../definition/workflow-definition.types';
import { ConversationResolver } from '../conversation-resolver';
import { HandlerContext, HandlerResult, NodeHandler } from '../node-handler.interface';

@Injectable()
export class AssignConversationHandler implements NodeHandler {
  readonly type = 'assign_conversation' as const;

  constructor(
    private readonly conversations: ConversationsService,
    private readonly resolver: ConversationResolver,
  ) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as AssignConversationConfig;
    const conversationId = await this.resolver.resolveConversationId(ctx);
    await this.conversations.assign(ctx.execution.organizationId, conversationId, {
      assigneeId: config.assigneeId ?? null,
      teamId: config.teamId ?? null,
      reason: `automation:${ctx.execution.workflowId}`,
    });
    return {
      output: {
        conversationId,
        assigneeId: config.assigneeId ?? null,
        teamId: config.teamId ?? null,
      },
      contextPatch: { conversationId },
    };
  }
}
