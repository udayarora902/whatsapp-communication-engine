import { Injectable } from '@nestjs/common';
import { ConversationsService } from '../../../inbox/conversations.service';
import { ToolExecutionContext, ToolExecutionError, ToolHandler } from '../tool-handler.interface';

@Injectable()
export class EscalateToHumanHandler implements ToolHandler {
  readonly key = 'escalate_to_human' as const;

  constructor(private readonly conversations: ConversationsService) {}

  async execute(input: Record<string, unknown>, context: ToolExecutionContext): Promise<unknown> {
    if (!context.conversationId) {
      throw new ToolExecutionError('NO_CONVERSATION', 'This tool needs an active conversation');
    }
    const reason = String(input.reason ?? 'Requested by AI agent').slice(0, 500);
    await this.conversations.requestHumanHandover(
      context.organizationId,
      context.conversationId,
      reason,
    );
    return { escalated: true, reason };
  }
}
