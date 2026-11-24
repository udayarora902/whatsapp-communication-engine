import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

// A tiny HTTP endpoint standing in for a customer's backend that subscribes to WhatsApp Communication Engine
// webhooks. It keeps the raw body of every delivery so signatures are checked byte for byte.

export async function startWebhookReceiver(port) {
  const deliveries = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      deliveries.push({
        path: req.url,
        headers: req.headers,
        raw: Buffer.concat(chunks).toString('utf8'),
        receivedAt: Date.now(),
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${port}/hooks/whatsapp-communication-engine`,
    deliveries,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// Mirrors the documented scheme: "t=<seconds>,v1=<hex HMAC-SHA256 of `${t}.${body}`>".
export function verifySignature(secret, rawBody, header, toleranceSeconds = 300) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=')));
  const timestamp = Number(parts.t);
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > toleranceSeconds) {
    return false;
  }
  const expected = Buffer.from(createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex'));
  const provided = Buffer.from(parts.v1 ?? '');
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}
