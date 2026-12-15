import { Conversation, Message } from '@prisma/client';
import { readSnoozedUntil } from './conversation-snooze.service';

export interface UserSummary {
  id: string;
  fullName: string;
  email: string;
  avatarUrl: string | null;
}

export interface ContactSummary {
  id: string;
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  phoneE164: string;
  email: string | null;
  optInStatus: string;
}

export interface LabelSummary {
  id: string;
  name: string;
  color: string | null;
}

export interface CompactMessage {
  id: string;
  conversationId: string;
  contactId: string;
  channelId: string;
  direction: string;
  type: string;
  status: string;
  body: string | null;
  mediaMimeType: string | null;
  senderUserId: string | null;
  senderType: string;
  errorCode: string | null;
  // Provider error text for failed messages, for example the reason Meta gave.
  errorMessage: string | null;
  createdAt: Date;
  sentAt: Date | null;
  deliveredAt: Date | null;
  readAt: Date | null;
  failedAt: Date | null;
}

export interface ConversationSummary {
  id: string;
  organizationId: string;
  channelId: string;
  contactId: string;
  status: string;
  priority: string;
  subject: string | null;
  assigneeId: string | null;
  teamId: string | null;
  lastMessageAt: Date | null;
  lastInboundAt: Date | null;
  lastOutboundAt: Date | null;
  unreadCount: number;
  firstResponseAt: Date | null;
  resolvedAt: Date | null;
  slaDueAt: Date | null;
  snoozedUntil: Date | null;
  firstResponseBreachedAt: Date | null;
  resolutionDueAt: Date | null;
  resolutionBreachedAt: Date | null;
  aiHandling: boolean;
  aiAgentId: string | null;
  metadata: unknown;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  contact: ContactSummary | null;
  assignee: UserSummary | null;
  team: { id: string; name: string } | null;
  labels: LabelSummary[];
  lastMessage: CompactMessage | null;
}

export const USER_SUMMARY_SELECT = {
  id: true,
  fullName: true,
  email: true,
  avatarUrl: true,
} as const;

export const CONTACT_SUMMARY_SELECT = {
  id: true,
  fullName: true,
  firstName: true,
  lastName: true,
  phoneE164: true,
  email: true,
  optInStatus: true,
} as const;

export function toCompactMessage(message: Message): CompactMessage {
  return {
    id: message.id,
    conversationId: message.conversationId,
    contactId: message.contactId,
    channelId: message.channelId,
    direction: message.direction,
    type: message.type,
    status: message.status,
    body: message.body,
    mediaMimeType: message.mediaMimeType,
    senderUserId: message.senderUserId,
    senderType: message.senderType,
    errorCode: message.errorCode,
    errorMessage: message.errorMessage,
    createdAt: message.createdAt,
    sentAt: message.sentAt,
    deliveredAt: message.deliveredAt,
    readAt: message.readAt,
    failedAt: message.failedAt,
  };
}

export interface ConversationWithRelations extends Conversation {
  contact?: ContactSummary | null;
  team?: { id: string; name: string } | null;
  labels?: Array<{ label: LabelSummary }>;
}

export function toConversationSummary(
  conversation: ConversationWithRelations,
  assignee: UserSummary | null,
  lastMessage: CompactMessage | null,
): ConversationSummary {
  return {
    id: conversation.id,
    organizationId: conversation.organizationId,
    channelId: conversation.channelId,
    contactId: conversation.contactId,
    status: conversation.status,
    priority: conversation.priority,
    subject: conversation.subject,
    assigneeId: conversation.assigneeId,
    teamId: conversation.teamId,
    lastMessageAt: conversation.lastMessageAt,
    lastInboundAt: conversation.lastInboundAt,
    lastOutboundAt: conversation.lastOutboundAt,
    unreadCount: conversation.unreadCount,
    firstResponseAt: conversation.firstResponseAt,
    resolvedAt: conversation.resolvedAt,
    slaDueAt: conversation.slaDueAt,
    snoozedUntil: readSnoozedUntil(conversation),
    firstResponseBreachedAt: conversation.firstResponseBreachedAt,
    resolutionDueAt: conversation.resolutionDueAt,
    resolutionBreachedAt: conversation.resolutionBreachedAt,
    aiHandling: conversation.aiHandling,
    aiAgentId: conversation.aiAgentId,
    metadata: conversation.metadata,
    version: conversation.version,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    contact: conversation.contact ?? null,
    assignee,
    team: conversation.team ?? null,
    labels: (conversation.labels ?? []).map((l) => l.label),
    lastMessage,
  };
}
