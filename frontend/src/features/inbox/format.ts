import type { Conversation, ContactSummary, Message } from './types';

const time = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'short' });
const dayMonth = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' });
const fullDay = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

// List meta stays short and fixed width: a time today, a weekday this week, a date otherwise.
export function listTime(iso: string | null, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days <= 0) return time.format(d);
  if (days < 7) return weekday.format(d);
  return dayMonth.format(d);
}

export function bubbleTime(iso: string): string {
  return time.format(new Date(iso));
}

export function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return fullDay.format(d);
}

export function contactName(contact: Pick<ContactSummary, 'fullName' | 'firstName' | 'lastName' | 'phoneE164'> | null | undefined): string {
  if (!contact) return 'Unknown contact';
  const name = contact.fullName?.trim() || [contact.firstName, contact.lastName].filter(Boolean).join(' ').trim();
  return name || contact.phoneE164;
}

export function initials(name: string | null | undefined): string {
  if (!name) return '';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((p) => Array.from(p)[0]?.toUpperCase() ?? '').join('');
}

const TYPE_LABELS: Record<string, string> = {
  IMAGE: 'Photo', VIDEO: 'Video', DOCUMENT: 'Document', AUDIO: 'Voice note', STICKER: 'Sticker', LOCATION: 'Location',
  CONTACTS: 'Contact card', INTERACTIVE: 'Interactive message', TEMPLATE: 'Template', REACTION: 'Reaction', SYSTEM: 'Update',
};

export function messagePreview(message: Message | null): string {
  if (!message) return 'No messages yet';
  const text = message.body?.trim();
  const prefix = message.direction === 'OUTBOUND' ? 'You: ' : '';
  if (text) return prefix + text;
  return prefix + (TYPE_LABELS[message.type] ?? 'Message');
}

export function typeLabel(type: string): string {
  return TYPE_LABELS[type] ?? 'Message';
}

export function isBreached(c: Pick<Conversation, 'status' | 'firstResponseBreachedAt' | 'resolutionBreachedAt'>): boolean {
  const live = c.status === 'OPEN' || c.status === 'PENDING';
  return live && Boolean(c.firstResponseBreachedAt || c.resolutionBreachedAt);
}

export function needsAttention(c: Conversation): boolean {
  return isBreached(c) || ((c.status === 'OPEN' || c.status === 'PENDING') && c.priority === 'URGENT');
}

// WhatsApp only allows free form replies within 24 hours of the customer's last message.
export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export function serviceWindowOpen(lastInboundAt: string | null, now = Date.now()): boolean {
  return Boolean(lastInboundAt) && now - Date.parse(lastInboundAt as string) < SERVICE_WINDOW_MS;
}

// Meta error codes the provider layer normalises to; anything else shows the raw code.
const ERROR_REASONS: Record<string, string> = {
  REENGAGEMENT_REQUIRED: 'The 24 hour window closed. Send a template instead.',
  MESSAGE_UNDELIVERABLE: 'WhatsApp could not deliver this to the customer.',
  PHONE_NOT_REGISTERED: 'This number is not registered on WhatsApp.',
  MARKETING_LIMIT_REACHED: 'The customer has reached the marketing message limit.',
  SPAM_RATE_LIMITED: 'WhatsApp limited sends from this number.',
  PAIR_RATE_LIMITED: 'Too many messages to this customer in a short time.',
  API_RATE_LIMITED: 'WhatsApp rate limited this number.',
  THROUGHPUT_LIMITED: 'WhatsApp rate limited this number.',
  MEDIA_UPLOAD_FAILED: 'The attachment could not be uploaded to WhatsApp.',
  MEDIA_DOWNLOAD_FAILED: 'WhatsApp could not fetch the attachment.',
  TEMPLATE_NOT_FOUND: 'The template does not exist on WhatsApp.',
  TEMPLATE_PAUSED: 'The template is paused by WhatsApp.',
  TEMPLATE_DISABLED: 'The template is disabled by WhatsApp.',
  TEMPLATE_PARAM_MISMATCH: 'The template variables do not match.',
  TOKEN_EXPIRED: 'The number needs to be reconnected.',
  ACCOUNT_LOCKED: 'The WhatsApp account is locked.',
  PAYMENT_ISSUE: 'The WhatsApp account has a payment issue.',
  PROVIDER_REJECTED: 'WhatsApp rejected this message.',
};

export function failureReason(code: string | null | undefined): string {
  if (!code) return 'Not delivered.';
  return ERROR_REASONS[code] ?? `Not delivered (${code.toLowerCase().replace(/_/g, ' ')}).`;
}
