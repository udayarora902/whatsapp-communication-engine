import { MessageStatus, MessageType } from '@prisma/client';
import {
  NormalizedAccountUpdate,
  NormalizedInboundMessage,
  NormalizedStatusUpdate,
  ParsedWebhook,
} from '../provider.interface';

type Json = Record<string, unknown>;

const STATUS_MAP: Record<string, MessageStatus> = {
  PENDING: MessageStatus.SENT,
  SERVER_ACK: MessageStatus.SENT,
  DELIVERY_ACK: MessageStatus.DELIVERED,
  READ: MessageStatus.READ,
  PLAYED: MessageStatus.READ,
  ERROR: MessageStatus.FAILED,
};

const MEDIA_KEYS: Array<[string, MessageType]> = [
  ['imageMessage', MessageType.IMAGE],
  ['videoMessage', MessageType.VIDEO],
  ['audioMessage', MessageType.AUDIO],
  ['documentMessage', MessageType.DOCUMENT],
  ['stickerMessage', MessageType.STICKER],
];

function obj(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

// Evolution sends "messages.upsert" in webhook bodies while the configuration API uses
// "MESSAGES_UPSERT"; both spellings are accepted.
export function normalizeEvolutionEvent(event: unknown): string {
  return (str(event) ?? '').toUpperCase().replace(/[.-]/g, '_');
}

// Only one to one chats are supported. Group, broadcast and newsletter jids are ignored.
export function phoneFromJid(jid: string | undefined): string | undefined {
  if (!jid || !jid.endsWith('@s.whatsapp.net')) {
    return undefined;
  }
  const digits = jid.split('@')[0].split(':')[0];
  return /^\d{6,15}$/.test(digits) ? digits : undefined;
}

function toDate(value: unknown): Date {
  const seconds = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : new Date();
}

function listOf(data: unknown): Json[] {
  if (Array.isArray(data)) {
    return data.map(obj);
  }
  const record = obj(data);
  return Array.isArray(record.messages) ? record.messages.map(obj) : [record];
}

export function parseEvolutionMessage(data: Json): NormalizedInboundMessage | null {
  const key = obj(data.key);
  const id = str(key.id);
  const from = phoneFromJid(str(key.remoteJid));
  if (!id || !from || key.fromMe === true) {
    return null;
  }
  const message = obj(data.message);
  const base = {
    providerMessageId: id,
    from,
    profileName: str(data.pushName),
    timestamp: toDate(data.messageTimestamp),
    contextProviderMessageId: str(obj(obj(message.extendedTextMessage).contextInfo).stanzaId),
    raw: { key, messageType: data.messageType },
  };
  const text = str(message.conversation) ?? str(obj(message.extendedTextMessage).text);
  if (text) {
    return { ...base, type: MessageType.TEXT, text };
  }
  for (const [field, type] of MEDIA_KEYS) {
    const media = obj(message[field]);
    if (Object.keys(media).length > 0) {
      return {
        ...base,
        type,
        text: str(media.caption),
        media: {
          providerMediaId: id,
          mimeType: str(media.mimetype)?.split(';')[0],
          caption: str(media.caption),
          filename: str(media.fileName),
        },
      };
    }
  }
  const location = obj(message.locationMessage);
  if (Object.keys(location).length > 0) {
    return {
      ...base,
      type: MessageType.LOCATION,
      location: {
        latitude: Number(location.degreesLatitude),
        longitude: Number(location.degreesLongitude),
        name: str(location.name),
        address: str(location.address),
      },
    };
  }
  const reaction = obj(message.reactionMessage);
  if (Object.keys(reaction).length > 0) {
    return { ...base, type: MessageType.REACTION, text: str(reaction.text) };
  }
  return { ...base, type: MessageType.UNKNOWN };
}

export function parseEvolutionStatus(data: Json): NormalizedStatusUpdate | null {
  const key = obj(data.key);
  const id = str(data.keyId) ?? str(key.id) ?? str(data.messageId);
  const status = STATUS_MAP[(str(data.status) ?? '').toUpperCase()];
  const fromMe = data.fromMe ?? key.fromMe;
  if (!id || !status || fromMe === false) {
    return null;
  }
  return {
    providerMessageId: id,
    status,
    timestamp: data.dateTime ? new Date(String(data.dateTime)) : new Date(),
    recipient: phoneFromJid(str(data.remoteJid) ?? str(key.remoteJid)),
    raw: { status: data.status },
  };
}

export function parseEvolutionWebhook(body: unknown): ParsedWebhook {
  const root = obj(body);
  const event = normalizeEvolutionEvent(root.event);
  const messages: NormalizedInboundMessage[] = [];
  const statuses: NormalizedStatusUpdate[] = [];
  const accountUpdates: NormalizedAccountUpdate[] = [];
  if (event === 'MESSAGES_UPSERT') {
    for (const item of listOf(root.data)) {
      const parsed = parseEvolutionMessage(item);
      if (parsed) {
        messages.push(parsed);
      }
    }
  } else if (event === 'MESSAGES_UPDATE') {
    for (const item of listOf(root.data)) {
      const parsed = parseEvolutionStatus(item);
      if (parsed) {
        statuses.push(parsed);
      }
    }
  } else if (event === 'CONNECTION_UPDATE') {
    const data = obj(root.data);
    const state = str(data.state);
    if (state) {
      accountUpdates.push({
        kind: 'connection',
        status: state,
        raw: { state, reason: data.statusReason },
      });
    }
  }
  return { entries: [{ messages, statuses, templateUpdates: [], accountUpdates }] };
}
