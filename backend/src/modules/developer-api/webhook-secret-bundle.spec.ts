import { eventCatalog, WEBHOOK_SCHEMA_VERSION } from './event-catalog';
import { presentDelivery, splitPayload, withMeta } from './webhook-delivery-meta';
import {
  decodeSecretBundle,
  encodeSecretBundle,
  validateCustomHeaders,
} from './webhook-secret-bundle';

describe('webhook secret bundle', () => {
  it('round trips the secret with custom headers', () => {
    const encoded = encodeSecretBundle({
      secret: 'whsec_x',
      headers: { Authorization: 'Bearer t' },
    });
    expect(decodeSecretBundle(encoded)).toEqual({
      secret: 'whsec_x',
      headers: { Authorization: 'Bearer t' },
    });
  });

  it('reads legacy plain secrets transparently', () => {
    expect(decodeSecretBundle('whsec_legacy')).toEqual({ secret: 'whsec_legacy', headers: {} });
    expect(decodeSecretBundle('{not json')).toEqual({ secret: '{not json', headers: {} });
  });

  it('rejects reserved, malformed and multi line headers', () => {
    expect(validateCustomHeaders({ Authorization: 'Bearer t', 'X-Tenant': 'acme' })).toEqual([]);
    expect(
      validateCustomHeaders({
        'Content-Type': 'text/plain',
        'x-whatsapp-communication-engine-signature': 'forged',
        'Proxy-Authorization': 'x',
        'bad name': 'x',
        'X-Inject': 'a\r\nb',
      }),
    ).toEqual([
      'header Content-Type is reserved',
      'header x-whatsapp-communication-engine-signature is reserved',
      'header Proxy-Authorization is reserved',
      'header name bad name is invalid',
      'header X-Inject must be a single line of at most 1024 characters',
    ]);
    const many = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`X-H${i}`, 'v']));
    expect(validateCustomHeaders(many)).toContain('at most 10 custom headers are allowed');
  });
});

describe('delivery metadata and catalog', () => {
  it('stores duration beside the envelope and strips it for clients', () => {
    const envelope = { id: 'e1', type: 'contact.created', schemaVersion: 1, data: {} };
    const payload = withMeta(envelope, { durationMs: 42, attemptedAt: '2026-01-01T00:00:00Z' });
    expect(splitPayload(payload as never)).toEqual({
      envelope,
      meta: { durationMs: 42, attemptedAt: '2026-01-01T00:00:00Z' },
    });
    const presented = presentDelivery({ payload } as never);
    expect(presented.payload).toEqual(envelope);
    expect(presented.durationMs).toBe(42);
    expect(presentDelivery({ payload: envelope } as never).durationMs).toBeNull();
  });

  it('documents a full JSON envelope example for every public event', () => {
    const catalog = eventCatalog();
    expect(catalog.schemaVersion).toBe(WEBHOOK_SCHEMA_VERSION);
    for (const entry of catalog.events) {
      expect(entry.description.length).toBeGreaterThan(0);
      expect(entry.envelopeExample).toMatchObject({
        type: entry.type,
        schemaVersion: 1,
        data: entry.example,
      });
      expect(Object.keys(entry.example).length).toBeGreaterThan(0);
    }
  });
});
