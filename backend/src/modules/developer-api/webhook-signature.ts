import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'X-WhatsApp-Communication-Engine-Signature';
export const EVENT_HEADER = 'X-WhatsApp-Communication-Engine-Event';
export const DELIVERY_HEADER = 'X-WhatsApp-Communication-Engine-Delivery';
export const TIMESTAMP_HEADER = 'X-WhatsApp-Communication-Engine-Timestamp';
export const DEFAULT_TOLERANCE_SECONDS = 300;

// Signature scheme: "t=<unix seconds>,v1=<hex HMAC-SHA256 of `${t}.${body}` keyed with the
// subscription secret>". Including the timestamp in the signed message lets receivers reject
// replays of old deliveries without storing anything.
export function signWebhookPayload(secret: string, body: string, timestampSeconds: number): string {
  const digest = createHmac('sha256', secret).update(`${timestampSeconds}.${body}`).digest('hex');
  return `t=${timestampSeconds},v1=${digest}`;
}

export function parseSignatureHeader(
  header: string,
): { timestamp: number; signatures: string[] } | null {
  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [key, value] = part.trim().split('=', 2);
    if (key === 't' && value && /^\d+$/.test(value)) {
      timestamp = Number(value);
    } else if (key === 'v1' && value) {
      signatures.push(value);
    }
  }
  if (timestamp === undefined || signatures.length === 0) {
    return null;
  }
  return { timestamp, signatures };
}

// Reference implementation receivers can copy. It is also used by the e2e tests.
export function verifyWebhookSignature(
  secret: string,
  body: string,
  header: string | undefined,
  options: { nowSeconds?: number; toleranceSeconds?: number } = {},
): boolean {
  if (!header) {
    return false;
  }
  const parsed = parseSignatureHeader(header);
  if (!parsed) {
    return false;
  }
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - parsed.timestamp) > (options.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS)) {
    return false;
  }
  const expected = Buffer.from(
    createHmac('sha256', secret).update(`${parsed.timestamp}.${body}`).digest('hex'),
  );
  let matched = false;
  for (const candidate of parsed.signatures) {
    const provided = Buffer.from(candidate);
    if (provided.length === expected.length && timingSafeEqual(provided, expected)) {
      matched = true;
    }
  }
  return matched;
}

export const VERIFICATION_SNIPPET = `// Node.js reference implementation. Use the raw request body, not a re-serialized object.
const { createHmac, timingSafeEqual } = require('node:crypto');

function verifyWhatsAppCommunicationEngineSignature(secret, rawBody, signatureHeader, toleranceSeconds = 300) {
  const parts = Object.fromEntries(
    signatureHeader.split(',').map((p) => p.trim().split('=')),
  );
  const timestamp = Number(parts.t);
  if (!Number.isFinite(timestamp)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - timestamp) > toleranceSeconds) return false;
  const expected = createHmac('sha256', secret).update(timestamp + '.' + rawBody).digest('hex');
  const provided = Buffer.from(parts.v1 ?? '');
  const wanted = Buffer.from(expected);
  return provided.length === wanted.length && timingSafeEqual(provided, wanted);
}

// Express example:
// app.post('/hooks/whatsapp-communication-engine', express.raw({ type: 'application/json' }), (req, res) => {
//   const ok = verifyWhatsAppCommunicationEngineSignature(process.env.WHATSAPP_COMMUNICATION_ENGINE_WEBHOOK_SECRET, req.body.toString('utf8'), req.get('X-WhatsApp-Communication-Engine-Signature'));
//   if (!ok) return res.status(401).end();
//   const event = JSON.parse(req.body.toString('utf8'));
//   // event.id is stable across retries and replays; use it for idempotency.
//   res.status(200).end();
// });`;
