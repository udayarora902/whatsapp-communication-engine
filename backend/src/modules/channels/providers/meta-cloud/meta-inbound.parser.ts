import { MessageType } from '@prisma/client';
import { InboundFlowReply, InboundReferral, NormalizedInboundMessage } from '../provider.interface';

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

export function asObject(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function epochSeconds(value: unknown): Date {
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
    if (interactive.type === 'nfm_reply') {
      return str(asObject(interactive.nfm_reply).body);
    }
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

// Click to WhatsApp ads and post links attach a referral object to the first customer message.
export function parseReferral(raw: unknown): InboundReferral | undefined {
  const referral = asObject(raw);
  if (Object.keys(referral).length === 0) {
    return undefined;
  }
  const out: InboundReferral = {
    sourceUrl: str(referral.source_url),
    sourceId: referral.source_id !== undefined ? String(referral.source_id) : undefined,
    sourceType: str(referral.source_type),
    headline: str(referral.headline),
    body: str(referral.body),
    mediaType: str(referral.media_type),
    imageUrl: str(referral.image_url),
    videoUrl: str(referral.video_url),
    thumbnailUrl: str(referral.thumbnail_url),
    ctwaClid: str(referral.ctwa_clid),
  };
  return Object.fromEntries(
    Object.entries(out).filter(([, v]) => v !== undefined),
  ) as InboundReferral;
}

// A completed Flow arrives as interactive.nfm_reply with the answers in a JSON encoded string.
// A malformed response_json still yields a reply with an empty response so the message is kept.
export function parseFlowReply(interactive: Json): InboundFlowReply | undefined {
  if (interactive.type !== 'nfm_reply') {
    return undefined;
  }
  const reply = asObject(interactive.nfm_reply);
  let response: Json = {};
  const rawJson = reply.response_json;
  if (typeof rawJson === 'string') {
    try {
      response = asObject(JSON.parse(rawJson));
    } catch {
      response = {};
    }
  } else {
    response = asObject(rawJson);
  }
  return {
    name: str(reply.name),
    body: str(reply.body),
    flowToken: str(response.flow_token),
    response,
  };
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
    const flowReply = parseFlowReply(normalized.interactive);
    if (flowReply) {
      normalized.flowReply = flowReply;
    }
  }
  const referral = parseReferral(message.referral);
  if (referral) {
    normalized.referral = referral;
  }
  return normalized;
}
