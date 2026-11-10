import { Injectable } from '@nestjs/common';
import { AiAgentRunnerService } from '../../../ai-agents/ai-agent-runner.service';
import { InvokeAiAgentConfig } from '../../definition/workflow-definition.types';
import { ConversationResolver } from '../conversation-resolver';
import { HandlerContext, HandlerResult, NodeHandler } from '../node-handler.interface';

@Injectable()
export class InvokeAiAgentHandler implements NodeHandler {
  readonly type = 'invoke_ai_agent' as const;

  constructor(
    private readonly runner: AiAgentRunnerService,
    private readonly resolver: ConversationResolver,
  ) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    const config = ctx.node.config as unknown as InvokeAiAgentConfig;
    const conversationId = await this.resolver.resolveConversationId(ctx);
    const messageId = await this.resolver.resolveMessageId(ctx, conversationId);
    await this.runner.enqueueInboundHandling({
      organizationId: ctx.execution.organizationId,
      agentId: config.agentId,
      conversationId,
      messageId,
    });
    return {
      output: { agentId: config.agentId, conversationId, messageId },
      contextPatch: { conversationId },
    };
  }
}
