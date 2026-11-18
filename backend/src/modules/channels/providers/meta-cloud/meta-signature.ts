import { createHmac, timingSafeEqual } from 'node:crypto';
import { ProviderCapabilities } from '../provider.interface';

export const META_CAPABILITIES: ProviderCapabilities = {
  text: true,
  template: true,
  media: true,
  interactive: true,
  location: true,
  reactions: true,
  templateManagement: true,
  webhooks: true,
  maxMediaBytes: 16 * 1024 * 1024,
  contacts: true,
  commerce: true,
  flows: true,
};

// Meta signs the exact raw bytes with the app secret. Comparison is constant time so the
// signature cannot be recovered byte by byte through response timing.
export function verifyMetaSignature(
  appSecret: string | undefined,
  rawBody: Buffer,
  signatureHeader: string | undefined,
): boolean {
  if (!appSecret || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const expected = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader.slice('sha256='.length), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
