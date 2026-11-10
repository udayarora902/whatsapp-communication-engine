import { MessageDirection, MessageType } from '@prisma/client';
import { LlmMessage } from '../llm/llm-provider.interface';

export interface TranscriptSourceMessage {
  direction: MessageDirection;
  type: MessageType;
  body: string | null;
  createdAt: Date;
}

export const TRANSCRIPT_WINDOW = 20;

export function describeMessage(message: TranscriptSourceMessage): string {
  if (message.body && message.body.trim().length > 0) {
    return message.body.trim();
  }
  return `[${message.type.toLowerCase()} message]`;
}

// Inbound messages become user turns and outbound messages assistant turns. Consecutive turns
// from the same side are merged, and the transcript always starts with a user turn because
// chat providers reject a leading assistant message.
export function buildTranscript(messages: TranscriptSourceMessage[]): LlmMessage[] {
  const ordered = [...messages].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const transcript: LlmMessage[] = [];
  for (const message of ordered) {
    if (message.type === 'SYSTEM') {
      continue;
    }
    const role: LlmMessage['role'] = message.direction === 'INBOUND' ? 'user' : 'assistant';
    const text = describeMessage(message);
    const last = transcript[transcript.length - 1];
    if (last && last.role === role) {
      last.content = `${last.content}\n${text}`;
      continue;
    }
    transcript.push({ role, content: text });
  }
  while (transcript.length > 0 && transcript[0].role !== 'user') {
    transcript.shift();
  }
  return transcript;
}

export function countAssistantTurns(messages: TranscriptSourceMessage[]): number {
  return messages.filter((m) => m.direction === 'OUTBOUND' && m.type !== 'SYSTEM').length;
}

export function latestInboundText(messages: TranscriptSourceMessage[]): string {
  const inbound = [...messages]
    .filter((m) => m.direction === 'INBOUND')
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  return inbound ? describeMessage(inbound) : '';
}
