import { request as undiciRequest } from 'undici';
import mediaMetadata from './fixtures/media-metadata.response.json';
import phoneNumbers from './fixtures/phone-numbers.response.json';
import sendResponse from './fixtures/send-message.response.json';
import templateCreated from './fixtures/template-create.response.json';
import { MetaCloudProvider } from './meta-cloud.provider';
import { MetaGraphClient } from './meta-graph.client';

jest.mock('undici', () => ({ request: jest.fn() }));

const BASE = 'https://graph.facebook.com/v21.0';
const TOKEN = 'EAAG-test-token';
const AUTH = { authorization: `Bearer ${TOKEN}` };
const ctx = {
  channelId: 'chan-1',
  organizationId: 'org-1',
  externalId: '106540352242922',
  wabaId: '102290129340398',
  settings: {},
  credentials: { access_token: TOKEN },
};

function setup(body: unknown = sendResponse) {
  const http = {
    requestJson: jest.fn().mockResolvedValue({ status: 200, headers: {}, body, rawBody: '' }),
  };
  const config = {
    get: (key: string) =>
      ({ 'meta.graphApiVersion': 'v21.0', 'meta.appSecret': 'app-secret' })[key],
  };
  const graph = new MetaGraphClient(http as never, config as never);
  return { http, provider: new MetaCloudProvider(graph, config as never) };
}

function expectPost(http: { requestJson: jest.Mock }, body: unknown) {
  expect(http.requestJson).toHaveBeenCalledWith(`${BASE}/106540352242922/messages`, {
    method: 'POST',
    headers: AUTH,
    body,
    retries: 0,
    timeoutMs: 15000,
  });
}

const envelope = {
  messaging_product: 'whatsapp',
  recipient_type: 'individual',
  to: '919811111111',
};

describe('Meta Cloud API request contract', () => {
  it('sends a text message', async () => {
    const { http, provider } = setup();
    const result = await provider.sendMessage(ctx, {
      type: 'text',
      to: '919811111111',
      text: 'Hello https://acme.test',
      previewUrl: true,
    });
    expectPost(http, {
      ...envelope,
      type: 'text',
      text: { body: 'Hello https://acme.test', preview_url: true },
    });
    expect(result.providerMessageId).toBe(sendResponse.messages[0].id);
  });

  it('sends a template with a header image, currency parameter and buttons', async () => {
    const { http, provider } = setup();
    await provider.sendMessage(ctx, {
      type: 'template',
      to: '919811111111',
      name: 'order_shipped',
      language: 'en_US',
      components: [
        { type: 'header', parameters: [{ type: 'image', value: 'https://cdn.acme.test/box.jpg' }] },
        {
          type: 'body',
          parameters: [
            { type: 'text', value: 'Asha' },
            { type: 'currency', value: 'INR:49900:Rs 499' },
          ],
        },
        {
          type: 'button',
          subType: 'url',
          index: 0,
          parameters: [{ type: 'text', value: 'ORD42' }],
        },
        {
          type: 'button',
          subType: 'quick_reply',
          index: 1,
          parameters: [{ type: 'payload', value: 'STOP' }],
        },
      ],
    });
    expectPost(http, {
      ...envelope,
      type: 'template',
      template: {
        name: 'order_shipped',
        language: { code: 'en_US' },
        components: [
          {
            type: 'header',
            parameters: [{ type: 'image', image: { link: 'https://cdn.acme.test/box.jpg' } }],
          },
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Asha' },
              {
                type: 'currency',
                currency: { code: 'INR', amount_1000: 499000, fallback_value: 'Rs 499' },
              },
            ],
          },
          {
            type: 'button',
            parameters: [{ type: 'text', text: 'ORD42' }],
            sub_type: 'url',
            index: '0',
          },
          {
            type: 'button',
            parameters: [{ type: 'payload', payload: 'STOP' }],
            sub_type: 'quick_reply',
            index: '1',
          },
        ],
      },
    });
  });

  it('sends an image by link with a caption', async () => {
    const { http, provider } = setup();
    await provider.sendMessage(ctx, {
      type: 'media',
      to: '919811111111',
      mediaType: 'image',
      url: 'https://cdn.acme.test/p.jpg',
      caption: 'Your parcel',
      filename: 'ignored.jpg',
    });
    expectPost(http, {
      ...envelope,
      type: 'image',
      image: { link: 'https://cdn.acme.test/p.jpg', caption: 'Your parcel' },
    });
  });

  it('passes interactive button and list objects through unchanged', async () => {
    const buttons = {
      type: 'button',
      body: { text: 'Confirm your slot?' },
      action: {
        buttons: [
          { type: 'reply', reply: { id: 'yes', title: 'Yes' } },
          { type: 'reply', reply: { id: 'no', title: 'No' } },
        ],
      },
    };
    const list = {
      type: 'list',
      header: { type: 'text', text: 'Menu' },
      body: { text: 'Pick a topic' },
      action: {
        button: 'Topics',
        sections: [{ title: 'Orders', rows: [{ id: 'track', title: 'Track order' }] }],
      },
    };
    for (const interactive of [buttons, list]) {
      const { http, provider } = setup();
      await provider.sendMessage(ctx, { type: 'interactive', to: '919811111111', interactive });
      expectPost(http, { ...envelope, type: 'interactive', interactive });
    }
  });

  it('sends a location', async () => {
    const { http, provider } = setup();
    await provider.sendMessage(ctx, {
      type: 'location',
      to: '919811111111',
      latitude: 12.9716,
      longitude: 77.5946,
      name: 'Acme Store',
      address: 'MG Road, Bengaluru',
    });
    expectPost(http, {
      ...envelope,
      type: 'location',
      location: {
        latitude: 12.9716,
        longitude: 77.5946,
        name: 'Acme Store',
        address: 'MG Road, Bengaluru',
      },
    });
  });

  it('creates a template on the WABA', async () => {
    const { http, provider } = setup(templateCreated);
    const components = [{ type: 'BODY', text: 'Hi {{1}}', example: { body_text: [['Asha']] } }];
    const created = await provider.createTemplate(ctx, {
      name: 'welcome',
      language: 'en',
      category: 'MARKETING',
      components,
    });
    expect(http.requestJson).toHaveBeenCalledWith(`${BASE}/102290129340398/message_templates`, {
      method: 'POST',
      headers: AUTH,
      body: { name: 'welcome', language: 'en', category: 'MARKETING', components },
      retries: 0,
      timeoutMs: 15000,
    });
    expect(created).toMatchObject({ externalId: '1234567890123456', status: 'PENDING' });
  });

  it('lists phone numbers of the WABA', async () => {
    const { http, provider } = setup(phoneNumbers);
    const numbers = await provider.listPhoneNumbers(ctx);
    expect(http.requestJson).toHaveBeenCalledWith(
      `${BASE}/102290129340398/phone_numbers?fields=id%2Cdisplay_phone_number%2Cverified_name%2Cquality_rating%2Cmessaging_limit_tier%2Cstatus`,
      { method: 'GET', headers: AUTH, body: undefined, retries: 2, timeoutMs: 15000 },
    );
    expect(numbers).toHaveLength(2);
    expect(numbers[0]).toMatchObject({
      phoneNumberId: '106540352242922',
      displayPhoneNumber: '+91 98111 11111',
      qualityRating: 'GREEN',
    });
  });

  it('downloads media through the lookaside url with the bearer token', async () => {
    const { http, provider } = setup(mediaMetadata);
    const request = undiciRequest as unknown as jest.Mock;
    request.mockResolvedValue({
      statusCode: 200,
      headers: { 'content-type': 'image/jpeg', 'content-length': '4' },
      body: { arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer, destroy: jest.fn() },
    });
    const media = await provider.downloadMedia(ctx, '1037543291543636', { maxBytes: 1024 });
    expect(http.requestJson).toHaveBeenCalledWith(`${BASE}/1037543291543636`, {
      method: 'GET',
      headers: AUTH,
      body: undefined,
      retries: 2,
      timeoutMs: 15000,
    });
    expect(request).toHaveBeenCalledWith(mediaMetadata.url, {
      method: 'GET',
      headers: AUTH,
      headersTimeout: 20000,
      bodyTimeout: 60000,
      maxRedirections: 2,
    });
    expect(media).toEqual({ buffer: Buffer.from([1, 2, 3, 4]), mimeType: 'image/jpeg' });
  });

  it('refuses media larger than the cap before downloading the body', async () => {
    const { provider } = setup({ ...mediaMetadata, file_size: 200 * 1024 * 1024 });
    const request = undiciRequest as unknown as jest.Mock;
    request.mockClear();
    await expect(
      provider.downloadMedia(ctx, '1037543291543636', { maxBytes: 100 * 1024 * 1024 }),
    ).rejects.toMatchObject({ code: 'MEDIA_TOO_LARGE', kind: 'TERMINAL' });
    expect(request).not.toHaveBeenCalled();
  });
});
