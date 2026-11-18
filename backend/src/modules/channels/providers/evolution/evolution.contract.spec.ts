import connect from './fixtures/connect.response.json';
import connectionState from './fixtures/connection-state.response.json';
import instanceCreate from './fixtures/instance-create.response.json';
import mediaBase64 from './fixtures/media-base64.response.json';
import sendText from './fixtures/send-text.response.json';
import { EvolutionClient } from './evolution.client';
import { EvolutionProvider } from './evolution.provider';

const BASE = 'https://evolution.acme.test';
const INSTANCE = 'qr-3f1c2d4e-0000-4000-8000-000000000001';
const ctx = {
  channelId: '3f1c2d4e-0000-4000-8000-000000000001',
  organizationId: 'org-1',
  externalId: INSTANCE,
  settings: {},
  credentials: { instance_token: 'instance-token', webhook_secret: 'hook-secret' },
};

function setup(body: unknown, overrides: Record<string, unknown> = {}, status = 200) {
  const http = {
    requestJson: jest.fn().mockResolvedValue({ status, headers: {}, body, rawBody: '' }),
  };
  const values: Record<string, unknown> = {
    'integrations.evolutionEnabled': true,
    'integrations.evolutionBaseUrl': `${BASE}/`,
    'integrations.evolutionApiKey': 'global-key',
    appUrl: 'https://app.whatsapp-communication-engine.test',
    apiPrefix: 'api',
    ...overrides,
  };
  const config = { get: (key: string) => values[key] };
  const client = new EvolutionClient(http as never, config as never);
  return { http, provider: new EvolutionProvider(client) };
}

const call = (path: string, init: Record<string, unknown>) => [`${BASE}/${path}`, init];

describe('Evolution API v2 request contract', () => {
  it('creates an instance with the webhook secret header and returns the QR code', async () => {
    const { http, provider } = setup(instanceCreate);
    const result = await provider.connectAccount(ctx, { externalId: INSTANCE });
    expect(http.requestJson.mock.calls[0]).toEqual(
      call('instance/create', {
        method: 'POST',
        headers: { apikey: 'global-key' },
        retries: 0,
        timeoutMs: 20000,
        body: {
          instanceName: INSTANCE,
          token: 'instance-token',
          qrcode: true,
          integration: 'WHATSAPP-BAILEYS',
          webhook: {
            url: `https://app.whatsapp-communication-engine.test/api/v1/webhooks/whatsapp/evolution/${ctx.channelId}`,
            byEvents: false,
            base64: false,
            headers: { apikey: 'hook-secret' },
            events: ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'CONNECTION_UPDATE'],
          },
        },
      }),
    );
    expect(result.details).toMatchObject({
      state: 'connecting',
      qrCode: instanceCreate.qrcode.base64,
    });
  });

  it('fetches a fresh QR code and the connection state with the instance token', async () => {
    const { http, provider } = setup(connect);
    await expect(provider.getQrCode(ctx)).resolves.toEqual({
      base64: connect.base64,
      pairingCode: 'WZYEH1YY',
      code: connect.code,
    });
    expect(http.requestJson.mock.calls[0]).toEqual(
      call(`instance/connect/${INSTANCE}`, {
        method: 'GET',
        headers: { apikey: 'instance-token' },
        body: undefined,
        retries: 2,
        timeoutMs: 20000,
      }),
    );
    http.requestJson.mockResolvedValue({ status: 200, headers: {}, body: connectionState });
    await expect(provider.getAccountStatus(ctx)).resolves.toMatchObject({ status: 'CONNECTED' });
    expect(http.requestJson.mock.calls[1][0]).toBe(`${BASE}/instance/connectionState/${INSTANCE}`);
  });

  it('logs out and deletes the instance on disconnect', async () => {
    const { http, provider } = setup({ status: 'SUCCESS', error: false });
    await provider.disconnectAccount(ctx);
    expect(http.requestJson.mock.calls.map((c) => [c[0], c[1].method])).toEqual([
      [`${BASE}/instance/logout/${INSTANCE}`, 'DELETE'],
      [`${BASE}/instance/delete/${INSTANCE}`, 'DELETE'],
    ]);
  });

  it('sends text and media with the documented bodies', async () => {
    const { http, provider } = setup(sendText);
    const sent = await provider.sendMessage(ctx, {
      type: 'text',
      to: '919811111111',
      text: 'Hello from WhatsApp Communication Engine',
    });
    expect(sent.providerMessageId).toBe('BAE594145F4C59B4');
    expect(http.requestJson.mock.calls[0]).toEqual(
      call(`message/sendText/${INSTANCE}`, {
        method: 'POST',
        headers: { apikey: 'instance-token' },
        retries: 0,
        timeoutMs: 20000,
        body: { number: '919811111111', text: 'Hello from WhatsApp Communication Engine', linkPreview: false },
      }),
    );
    await provider.sendMessage(ctx, {
      type: 'media',
      to: '919811111111',
      mediaType: 'document',
      url: 'https://cdn.acme.test/invoice.pdf',
      caption: 'Invoice',
      filename: 'invoice.pdf',
    });
    expect(http.requestJson.mock.calls[1]).toEqual(
      call(`message/sendMedia/${INSTANCE}`, {
        method: 'POST',
        headers: { apikey: 'instance-token' },
        retries: 0,
        timeoutMs: 20000,
        body: {
          number: '919811111111',
          mediatype: 'document',
          media: 'https://cdn.acme.test/invoice.pdf',
          caption: 'Invoice',
          fileName: 'invoice.pdf',
        },
      }),
    );
  });

  it('rejects templates and interactive messages terminally without calling the gateway', async () => {
    const { http, provider } = setup(sendText);
    await expect(
      provider.sendMessage(ctx, { type: 'template', to: '9198', name: 'x', language: 'en' }),
    ).rejects.toMatchObject({ code: 'CAPABILITY_NOT_SUPPORTED', kind: 'TERMINAL' });
    await expect(
      provider.sendMessage(ctx, {
        type: 'rich',
        to: '9198',
        content: { kind: 'buttons', body: 'Pick', buttons: [{ id: 'a', title: 'A' }] },
      }),
    ).rejects.toMatchObject({ code: 'CAPABILITY_NOT_SUPPORTED', kind: 'TERMINAL' });
    await expect(provider.createTemplate()).rejects.toMatchObject({
      code: 'TEMPLATES_UNSUPPORTED',
    });
    expect(http.requestJson).not.toHaveBeenCalled();
    expect(provider.getCapabilities()).toMatchObject({
      unofficial: true,
      template: false,
      commerce: false,
      flows: false,
      contacts: false,
    });
  });

  it('downloads media as base64 and enforces the size cap', async () => {
    const { http, provider } = setup(mediaBase64);
    const media = await provider.downloadMedia(ctx, '3EB0C767D26A1D8C', { maxBytes: 1024 });
    expect(media).toEqual({
      buffer: Buffer.from([1, 2, 3, 4]),
      mimeType: 'image/jpeg',
      filename: '3EB0C767D26A1D8C.jpeg',
    });
    expect(http.requestJson.mock.calls[0]).toEqual(
      call(`chat/getBase64FromMediaMessage/${INSTANCE}`, {
        method: 'POST',
        headers: { apikey: 'instance-token' },
        retries: 2,
        timeoutMs: 20000,
        body: { message: { key: { id: '3EB0C767D26A1D8C' } }, convertToMp4: false },
      }),
    );
    await expect(
      provider.downloadMedia(ctx, '3EB0C767D26A1D8C', { maxBytes: 2 }),
    ).rejects.toMatchObject({ code: 'MEDIA_TOO_LARGE' });
  });

  it('fails every call with PROVIDER_DISABLED when the feature flag is off', async () => {
    const { http, provider } = setup(sendText, { 'integrations.evolutionEnabled': false });
    await expect(
      provider.sendMessage(ctx, { type: 'text', to: '919811111111', text: 'hi' }),
    ).rejects.toMatchObject({ code: 'PROVIDER_DISABLED', kind: 'TERMINAL' });
    expect(http.requestJson).not.toHaveBeenCalled();
  });

  it.each([
    [401, 'AUTH_EXCEPTION', 'TERMINAL'],
    [404, 'INSTANCE_NOT_FOUND', 'TERMINAL'],
    [400, 'INVALID_PARAMETER', 'TERMINAL'],
    [429, 'API_RATE_LIMITED', 'RETRYABLE'],
    [500, 'PROVIDER_UNAVAILABLE', 'RETRYABLE'],
  ])('maps HTTP %i to %s', async (status, code, kind) => {
    const body = {
      status,
      error: 'Not Found',
      response: { message: ['The instance does not exist'] },
    };
    const { provider } = setup(body, {}, status);
    await expect(provider.getAccountStatus(ctx)).rejects.toMatchObject({
      code,
      kind,
      httpStatus: status,
    });
  });
});
