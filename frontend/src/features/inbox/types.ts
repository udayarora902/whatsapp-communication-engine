// Narrow response shapes for the inbox endpoints. The generated schema leaves most of these
// untyped, so only the fields the screens read are described here.

export type ConversationStatus = 'OPEN' | 'PENDING' | 'SNOOZED' | 'RESOLVED' | 'CLOSED';
export type Priority = 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT';
export type MessageStatus = 'QUEUED' | 'SENDING' | 'ACCEPTED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | 'RECEIVED';

export interface UserSummary {
  id: string;
  fullName: string;
  email: string;
  avatarUrl?: string | null;
}

export interface LabelSummary {
  id: string;
  name: string;
  color: string | null;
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

export interface Message {
  id: string;
  conversationId: string;
  direction: 'INBOUND' | 'OUTBOUND';
  type: string;
  status: MessageStatus | 'PENDING';
  body: string | null;
  mediaMimeType: string | null;
  senderUserId: string | null;
  senderType: string;
  errorCode: string | null;
  errorMessage?: string | null;
  createdAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  failedAt: string | null;
  payload?: Record<string, unknown> | null;
  mediaUrl?: string | null;
}

export interface Conversation {
  id: string;
  channelId: string;
  contactId: string;
  status: ConversationStatus;
  priority: Priority;
  subject: string | null;
  assigneeId: string | null;
  teamId: string | null;
  lastMessageAt: string | null;
  lastInboundAt: string | null;
  unreadCount: number;
  slaDueAt: string | null;
  snoozedUntil: string | null;
  firstResponseAt: string | null;
  firstResponseBreachedAt: string | null;
  resolutionBreachedAt: string | null;
  aiHandling: boolean;
  aiAgentId: string | null;
  version: number;
  contact: ContactSummary | null;
  assignee: UserSummary | null;
  team: { id: string; name: string } | null;
  labels: LabelSummary[];
  lastMessage: Message | null;
}

export interface ConversationDetail extends Omit<Conversation, 'contact' | 'lastMessage'> {
  referral: Record<string, unknown> | null;
  contact: ContactSummary & {
    locale?: string | null;
    tags: Array<{ id: string; name: string; color: string | null }>;
    conversationsCount: number;
    consent: { status: string; optedInAt: string | null; optedOutAt: string | null };
  };
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface Note {
  id: string;
  body: string;
  createdAt: string;
  author: UserSummary | null;
}

export interface SavedReply {
  id: string;
  shortcut: string;
  title: string;
  body: string;
}

export interface Template {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  components: Array<{ type: string; text?: string; format?: string }>;
}

export interface Team {
  id: string;
  name: string;
  members: Array<{ user: UserSummary }>;
}

export interface Member {
  user: UserSummary;
}

export interface AiAgent {
  id: string;
  name: string;
  status: string;
}

export interface Paginated<T> {
  items: T[];
  total: number;
}

export interface TimelineItem {
  type: string;
  id: string;
  occurredAt: string;
  data: Record<string, unknown>;
}
