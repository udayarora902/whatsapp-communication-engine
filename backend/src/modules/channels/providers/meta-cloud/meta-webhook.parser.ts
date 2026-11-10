import { MessageStatus, MessageType, TemplateStatus } from '@prisma/client';
import {
  NormalizedAccountUpdate,
  NormalizedInboundMessage,
  NormalizedStatusUpdate,
  NormalizedTemplateStatusUpdate,
  ParsedWebhook,
  ParsedWebhookEntry,
} from '../provider.interface';

type Json = Record<string, unknown>;

const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'document', 'sticker']);

const TYPE_MAP: Record<string, MessageType> = {
  text: MessageType.TEXT,
  image: MessageType.IMAGE,
  video: MessageType.VIDEO,
  audio: MessageType.AUDIO,
  document: MessageType.DOCUMENT,
  sticker: MessageType.STICKER,
  location: MessageType.LOCATION,
  contacts: MessageType.CONTACTS,
  interactive: MessageType.INTERACTIVE,
  button: MessageType.INTERACTIVE,
  reaction: MessageType.REACTION,
  system: MessageType.SYSTEM,
};

const STATUS_MAP: Record<string, MessageStatus> = {
  sent: MessageStatus.SENT,
  delivered: MessageStatus.DELIVERED,
  read: MessageStatus.READ,
  failed: MessageStatus.FAILED,
};

const TEMPLATE_STATUS_MAP: Record<string, TemplateStatus> = {
  APPROVED: TemplateStatus.APPROVED,
  REJECTED: TemplateStatus.REJECTED,
  PENDING: TemplateStatus.PENDING,
  PENDING_DELETION: TemplateStatus.DISABLED,
  DELETED: TemplateStatus.DISABLED,
  DISABLED: TemplateStatus.DISABLED,
  PAUSED: TemplateStatus.PAUSED,
  IN_APPEAL: TemplateStatus.PENDING,
  FLAGGED: TemplateStatus.PAUSED,
  REINSTATED: TemplateStatus.APPROVED,
};

function asObject(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function epochSeconds(value: unknown): Date {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date();
}

function extractText(type: string, message: Json): string | undefined {
  if (type === 'text') {
    return str(asObject(message.text).body);
  }
  if (MEDIA_TYPES.has(type)) {
    return str(asObject(message[type]).caption);
  }
  if (type === 'interactive') {
    const interactive = asObject(message.interactive);
    const reply = asObject(interactive.button_reply ?? interactive.list_reply);
    return str(reply.title) ?? str(reply.id);
  }
  if (type === 'button') {
    return str(asObject(message.button).text) ?? str(asObject(message.button).payload);
  }
  if (type === 'reaction') {
    return str(asObject(message.reaction).emoji);
  }
  if (type === 'location') {
    const location = asObject(message.location);
    return str(location.name) ?? str(location.address);
  }
  return undefined;
}

export function parseInboundMessage(
  raw: unknown,
  profiles: Map<string, string>,
): NormalizedInboundMessage | null {
  const message = asObject(raw);
  const id = str(message.id);
  const from = str(message.from);
  if (!id || !from) {
    return null;
  }
  const type = str(message.type) ?? 'unknown';
  const normalized: NormalizedInboundMessage = {
    providerMessageId: id,
    from,
    profileName: profiles.get(from),
    timestamp: epochSeconds(message.timestamp),
    type: TYPE_MAP[type] ?? MessageType.UNKNOWN,
    text: extractText(type, message),
    contextProviderMessageId: str(asObject(message.context).id),
    raw: message,
  };
  if (MEDIA_TYPES.has(type)) {
    const media = asObject(message[type]);
    const mediaId = str(media.id);
    if (mediaId) {
      normalized.media = {
        providerMediaId: mediaId,
        mimeType: str(media.mime_type),
        sha256: str(media.sha256),
        caption: str(media.caption),
        filename: str(media.filename),
      };
    }
  }
  if (type === 'location') {
    const location = asObject(message.location);
    normalized.location = {
      latitude: Number(location.latitude),
      longitude: Number(location.longitude),
      name: str(location.name),
      address: str(location.address),
    };
  }
  if (type === 'interactive' || type === 'button') {
    normalized.interactive = asObject(message.interactive ?? message.button);
  }
  return normalized;
}

export function parseStatusUpdate(raw: unknown): NormalizedStatusUpdate | null {
  const status = asObject(raw);
  const id = str(status.id);
  const mapped = STATUS_MAP[str(status.status) ?? ''];
  if (!id || !mapped) {
    return null;
  }
  const firstError = asObject(asArray(status.errors)[0]);
  const code = firstError.code !== undefined ? String(firstError.code) : undefined;
  return {
    providerMessageId: id,
    status: mapped,
    timestamp: epochSeconds(status.timestamp),
    recipient: str(status.recipient_id),
    errorCode: code,
    errorMessage:
      str(asObject(firstError.error_data).details) ??
      str(firstError.message) ??
      str(firstError.title),
    raw: status,
  };
}

export function parseTemplateStatusUpdate(raw: unknown): NormalizedTemplateStatusUpdate | null {
  const value = asObject(raw);
  const event = str(value.event);
  const mapped = event ? TEMPLATE_STATUS_MAP[event] : undefined;
  if (!mapped) {
    return null;
  }
  const reason = str(value.reason);
  return {
    externalId:
      value.message_template_id !== undefined ? String(value.message_template_id) : undefined,
    name: str(value.message_template_name),
    language: str(value.message_template_language),
    status: mapped,
    reason: reason && reason !== 'NONE' ? reason : undefined,
    raw: value,
  };
}

export function parseAccountUpdate(field: string, raw: unknown): NormalizedAccountUpdate {
  const value = asObject(raw);
  if (field === 'phone_number_quality_update') {
    return {
      kind: 'phone_quality',
      displayPhoneNumber: str(value.display_phone_number),
      qualityRating: str(value.event),
      messagingTier: str(value.current_limit),
      raw: value,
    };
  }
  if (field === 'account_review_update') {
    return { kind: 'account_review', status: str(value.decision), raw: value };
  }
  if (field === 'account_update') {
    return {
      kind: 'account_update',
      displayPhoneNumber: str(value.phone_number),
      status: str(value.event),
      raw: value,
    };
  }
  if (field === 'business_capability_update') {
    return {
      kind: 'account_quality',
      messagingTier: value.max_daily_conversation_per_phone
        ? String(value.max_daily_conversation_per_phone)
        : undefined,
      raw: value,
    };
  }
  return { kind: 'unknown', raw: value };
}

const ACCOUNT_FIELDS = new Set([
  'phone_number_quality_update',
  'account_review_update',
  'account_update',
  'business_capability_update',
  'phone_number_name_update',
]);

export function parseMetaWebhook(body: unknown): ParsedWebhook {
  const root = asObject(body);
  const entries: ParsedWebhookEntry[] = [];
  for (const rawEntry of asArray(root.entry)) {
    const entry = asObject(rawEntry);
    const wabaId = entry.id !== undefined ? String(entry.id) : undefined;
    for (const rawChange of asArray(entry.changes)) {
      const change = asObject(rawChange);
      const field = str(change.field) ?? '';
      const value = asObject(change.value);
      const parsed: ParsedWebhookEntry = {
        wabaId,
        messages: [],
        statuses: [],
        templateUpdates: [],
        accountUpdates: [],
      };
      if (field === 'messages') {
        const metadata = asObject(value.metadata);
        parsed.phoneNumberId = str(metadata.phone_number_id);
        parsed.displayPhoneNumber = str(metadata.display_phone_number);
        const profiles = new Map<string, string>();
        for (const contact of asArray(value.contacts)) {
          const c = asObject(contact);
          const waId = str(c.wa_id);
          const name = str(asObject(c.profile).name);
          if (waId && name) {
            profiles.set(waId, name);
          }
        }
        for (const m of asArray(value.messages)) {
          const normalized = parseInboundMessage(m, profiles);
          if (normalized) {
            parsed.messages.push(normalized);
          }
        }
        for (const s of asArray(value.statuses)) {
          const normalized = parseStatusUpdate(s);
          if (normalized) {
            parsed.statuses.push(normalized);
          }
        }
      } else if (field === 'message_template_status_update') {
        const normalized = parseTemplateStatusUpdate(value);
        if (normalized) {
          parsed.templateUpdates.push(normalized);
        }
      } else if (ACCOUNT_FIELDS.has(field)) {
        parsed.accountUpdates.push(parseAccountUpdate(field, value));
      }
      entries.push(parsed);
    }
  }
  return { entries };
}
