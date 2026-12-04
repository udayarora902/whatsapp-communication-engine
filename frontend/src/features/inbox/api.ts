import { apiFetch } from '@/lib/api/client';
import type {
  AiAgent,
  Conversation,
  ConversationDetail,
  CursorPage,
  LabelSummary,
  Member,
  Message,
  Note,
  Paginated,
  SavedReply,
  Team,
  Template,
  TimelineItem,
} from './types';

export interface InboxFilters {
  status: string;
  assignee: string;
  team: string;
  channel: string;
  label: string;
  priority: string;
  unread: boolean;
  ai: string;
  q: string;
}

// Query keys are rooted at 'inbox' so a reconnect or a workspace switch can drop them together.
export const inboxKeys = {
  all: ['inbox'] as const,
  lists: () => ['inbox', 'list'] as const,
  list: (filters: InboxFilters) => ['inbox', 'list', filters] as const,
  detail: (id: string) => ['inbox', 'conversation', id] as const,
  messages: (id: string) => ['inbox', 'messages', id] as const,
  notes: (id: string) => ['inbox', 'notes', id] as const,
  timeline: (contactId: string) => ['inbox', 'timeline', contactId] as const,
};

export const PAGE_SIZE = 25;

export function listQuery(filters: InboxFilters, cursor?: string | null): string {
  const p = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (filters.status && filters.status !== 'ALL') p.set('status', filters.status);
  if (filters.assignee && filters.assignee !== 'any') p.set('assigneeId', filters.assignee);
  if (filters.team) p.set('teamId', filters.team);
  if (filters.channel) p.set('channelId', filters.channel);
  if (filters.label) p.set('labelIds', filters.label);
  if (filters.priority) p.set('priority', filters.priority);
  if (filters.unread) p.set('unreadOnly', 'true');
  if (filters.ai === 'yes' || filters.ai === 'no') p.set('aiHandling', String(filters.ai === 'yes'));
  if (filters.q.trim()) p.set('search', filters.q.trim());
  if (cursor) p.set('cursor', cursor);
  return p.toString();
}

export const fetchConversations = (filters: InboxFilters, cursor?: string | null) =>
  apiFetch<CursorPage<Conversation>>(`/conversations?${listQuery(filters, cursor)}`);

export const fetchConversation = (id: string) => apiFetch<ConversationDetail>(`/conversations/${id}`);

export const fetchMessages = (id: string, cursor?: string | null) =>
  apiFetch<CursorPage<Message>>(`/conversations/${id}/messages?limit=30${cursor ? `&cursor=${cursor}` : ''}`);

export const fetchNotes = (id: string) => apiFetch<Note[]>(`/conversations/${id}/notes`);

export interface ReplyBody {
  type: 'TEXT' | 'TEMPLATE' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' | 'AUDIO';
  text?: string;
  template?: { name: string; language: string; components?: Array<Record<string, unknown>> };
  media?: { storageKey: string; caption?: string; filename?: string; mimeType?: string };
  idempotencyKey: string;
}

export const sendReply = (id: string, body: ReplyBody) =>
  apiFetch<Message>(`/conversations/${id}/messages`, { method: 'POST', json: body });

export const addNote = (id: string, body: string) =>
  apiFetch<Note>(`/conversations/${id}/notes`, { method: 'POST', json: { body } });

export const markRead = (id: string) => apiFetch<unknown>(`/conversations/${id}/read`, { method: 'POST' });

export const updateConversation = (
  id: string,
  body: { status?: string; snoozedUntil?: string; priority?: string; expectedVersion?: number },
) => apiFetch<unknown>(`/conversations/${id}`, { method: 'PATCH', json: body });

export const assignConversation = (
  id: string,
  body: { assigneeId?: string | null; teamId?: string | null; expectedVersion?: number },
) => apiFetch<unknown>(`/conversations/${id}/assign`, { method: 'POST', json: body });

export const handover = (id: string) => apiFetch<unknown>(`/conversations/${id}/handover`, { method: 'POST', json: {} });

export const setAiHandling = (id: string, enabled: boolean, aiAgentId?: string) =>
  apiFetch<unknown>(`/conversations/${id}/ai`, { method: 'POST', json: { enabled, aiAgentId } });

export const changeLabels = (id: string, labelIds: string[], add: boolean) =>
  apiFetch<LabelSummary[]>(`/conversations/${id}/labels`, { method: add ? 'POST' : 'DELETE', json: { labelIds } });

export const fetchLabels = () => apiFetch<LabelSummary[]>('/conversation-labels');
export const fetchTeams = () => apiFetch<Team[]>('/teams');
export const fetchMembers = () => apiFetch<Paginated<Member>>('/members?pageSize=100');
export const fetchAiAgents = () => apiFetch<Paginated<AiAgent>>('/ai-agents?pageSize=50');
export const fetchChannels = () => apiFetch<Array<{ id: string; name: string }>>('/channels');
export const fetchSavedReplies = () => apiFetch<SavedReply[]>('/saved-replies');

export const renderSavedReply = (id: string, conversationId: string) =>
  apiFetch<{ rendered: string }>(`/saved-replies/${id}/render?conversationId=${conversationId}`);

export const fetchTemplates = (channelId: string) =>
  apiFetch<Paginated<Template>>(`/templates?status=APPROVED&channelId=${channelId}&pageSize=100`);

export const fetchTimeline = (contactId: string) =>
  apiFetch<{ items: TimelineItem[] }>(`/contacts/${contactId}/timeline?limit=50`);

export function uploadMedia(file: File) {
  const form = new FormData();
  form.append('file', file);
  return apiFetch<{ storageKey: string; mimeType: string; size: number }>('/media', { method: 'POST', body: form });
}
