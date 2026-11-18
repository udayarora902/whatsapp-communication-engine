import { createHmac } from 'node:crypto';

// Link preview crawlers fetch every URL in a chat as soon as it is sent. WhatsApp itself is one of
// them, so counting these would report a click for every delivered message.
const BOT_PATTERNS = [
  /whatsapp/i,
  /facebookexternalhit/i,
  /facebot/i,
  /facebookcatalog/i,
  /twitterbot/i,
  /slackbot/i,
  /slack-imgproxy/i,
  /telegrambot/i,
  /googlebot/i,
  /bingbot/i,
  /discordbot/i,
  /linkedinbot/i,
  /skypeuripreview/i,
  /applebot/i,
  /embedly/i,
  /\bbot\b|crawler|spider|headlesschrome/i,
];

export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) {
    return false;
  }
  return BOT_PATTERNS.some((pattern) => pattern.test(userAgent));
}

// A keyed hash lets unique visitors be counted without ever persisting a raw address.
export function hashIp(ip: string | null | undefined, salt: string): string | null {
  if (!ip) {
    return null;
  }
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return createHmac('sha256', salt).update(normalized).digest('hex');
}

export function truncate(value: string | null | undefined, max: number): string | null {
  if (!value) {
    return null;
  }
  return value.length > max ? value.slice(0, max) : value;
}
