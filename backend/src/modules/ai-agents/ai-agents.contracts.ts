export interface AiInboundHandlingInput {
  organizationId: string;
  agentId: string;
  conversationId: string;
  messageId: string;
}

export interface AiAgentRunnerPort {
  enqueueInboundHandling(input: AiInboundHandlingInput): Promise<void>;
}
