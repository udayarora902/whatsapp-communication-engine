import sendResponse from './fixtures/send-message.response.json';
import { MetaCloudProvider } from './meta-cloud.provider';
import { MetaGraphClient } from './meta-graph.client';
import { RichContent } from '../provider.interface';

jest.mock('undici', () => ({ request: jest.fn() }));

const BASE = 'https://graph.facebook.com/v21.0';
const TOKEN = 'EAAG-test-token';
const ctx = {
  channelId: 'chan-1',
  organizationId: 'org-1',
  externalId: '106540352242922',
  wabaId: '102290129340398',
  settings: {},
  credentials: { access_token: TOKEN },
};
const envelope = {
  messaging_product: 'whatsapp',
  recipient_type: 'individual',
  to: '919811111111',
};

function setup() {
  const http = {
    requestJson: jest
      .fn()
      .mockResolvedValue({ status: 200, headers: {}, body: sendResponse, rawBody: '' }),
  };
  const config = { get: (key: string) => ({ 'meta.graphApiVersion': 'v21.0' })[key] };
  const graph = new MetaGraphClient(http as never, config as never);
  return { http, provider: new MetaCloudProvider(graph, config as never) };
}

async function sentBody(content: RichContent): Promise<unknown> {
  const { http, provider } = setup();
  await provider.sendMessage(ctx, { type: 'rich', to: '919811111111', content });
  expect(http.requestJson).toHaveBeenCalledWith(`${BASE}/106540352242922/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${TOKEN}` },
    body: expect.any(Object),
    retries: 0,
    timeoutMs: 15000,
  });
  return http.requestJson.mock.calls[0][1].body;
}

describe('Meta rich message request contract', () => {
  it('sends reply buttons with an image header and footer', async () => {
    const body = await sentBody({
      kind: 'buttons',
      body: 'Is your order correct?',
      footer: 'Acme Retail',
      header: { type: 'image', url: 'https://cdn.acme.test/order.jpg' },
      buttons: [
        { id: 'confirm', title: 'Yes' },
        { id: 'change', title: 'Change it' },
      ],
    });
    expect(body).toEqual({
      ...envelope,
      type: 'interactive',
      interactive: {
        type: 'button',
        header: { type: 'image', image: { link: 'https://cdn.acme.test/order.jpg' } },
        body: { text: 'Is your order correct?' },
        footer: { text: 'Acme Retail' },
        action: {
          buttons: [
            { type: 'reply', reply: { id: 'confirm', title: 'Yes' } },
            { type: 'reply', reply: { id: 'change', title: 'Change it' } },
          ],
        },
      },
    });
  });

  it('sends a list with sections and row descriptions', async () => {
    const body = await sentBody({
      kind: 'list',
      header: 'Pick a slot',
      body: 'Available delivery slots',
      buttonText: 'Choose slot',
      sections: [
        {
          title: 'Tomorrow',
          rows: [
            { id: 'slot-am', title: 'Morning', description: '9 to 12' },
            { id: 'slot-pm', title: 'Evening' },
          ],
        },
      ],
    });
    expect(body).toEqual({
      ...envelope,
      type: 'interactive',
      interactive: {
        type: 'list',
        header: { type: 'text', text: 'Pick a slot' },
        body: { text: 'Available delivery slots' },
        action: {
          button: 'Choose slot',
          sections: [
            {
              title: 'Tomorrow',
              rows: [
                { id: 'slot-am', title: 'Morning', description: '9 to 12' },
                { id: 'slot-pm', title: 'Evening' },
              ],
            },
          ],
        },
      },
    });
  });

  it('sends a cta_url message', async () => {
    expect(
      await sentBody({
        kind: 'cta_url',
        body: 'Track your parcel',
        displayText: 'Track order',
        url: 'https://acme.test/track/A1',
      }),
    ).toEqual({
      ...envelope,
      type: 'interactive',
      interactive: {
        type: 'cta_url',
        body: { text: 'Track your parcel' },
        action: {
          name: 'cta_url',
          parameters: { display_text: 'Track order', url: 'https://acme.test/track/A1' },
        },
      },
    });
  });

  it('sends single product, multi product and catalog messages', async () => {
    expect(
      await sentBody({
        kind: 'product',
        catalogId: '1489071918471987',
        productRetailerId: 'SKU-1',
        body: 'Back in stock',
      }),
    ).toEqual({
      ...envelope,
      type: 'interactive',
      interactive: {
        type: 'product',
        body: { text: 'Back in stock' },
        action: { catalog_id: '1489071918471987', product_retailer_id: 'SKU-1' },
      },
    });
    expect(
      await sentBody({
        kind: 'product_list',
        catalogId: '1489071918471987',
        header: 'Sneakers',
        body: 'Our picks for you',
        footer: 'Free shipping',
        sections: [
          { title: 'Running', productRetailerIds: ['SKU-1', 'SKU-2'] },
          { title: 'Casual', productRetailerIds: ['SKU-3'] },
        ],
      }),
    ).toEqual({
      ...envelope,
      type: 'interactive',
      interactive: {
        type: 'product_list',
        header: { type: 'text', text: 'Sneakers' },
        body: { text: 'Our picks for you' },
        footer: { text: 'Free shipping' },
        action: {
          catalog_id: '1489071918471987',
          sections: [
            {
              title: 'Running',
              product_items: [{ product_retailer_id: 'SKU-1' }, { product_retailer_id: 'SKU-2' }],
            },
            { title: 'Casual', product_items: [{ product_retailer_id: 'SKU-3' }] },
          ],
        },
      },
    });
    expect(
      await sentBody({
        kind: 'catalog',
        body: 'Browse the shop',
        thumbnailProductRetailerId: 'SKU-1',
      }),
    ).toEqual({
      ...envelope,
      type: 'interactive',
      interactive: {
        type: 'catalog_message',
        body: { text: 'Browse the shop' },
        action: {
          name: 'catalog_message',
          parameters: { thumbnail_product_retailer_id: 'SKU-1' },
        },
      },
    });
  });

  it('sends location request, reaction and contacts messages', async () => {
    expect(await sentBody({ kind: 'location_request', body: 'Share your location' })).toEqual({
      ...envelope,
      type: 'interactive',
      interactive: {
        type: 'location_request_message',
        body: { text: 'Share your location' },
        action: { name: 'send_location' },
      },
    });
    expect(
      await sentBody({ kind: 'reaction', messageId: 'wamid.ABC', emoji: '\u{1F44D}' }),
    ).toEqual({
      ...envelope,
      type: 'reaction',
      reaction: { message_id: 'wamid.ABC', emoji: '\u{1F44D}' },
    });
    expect(
      await sentBody({
        kind: 'contacts',
        contacts: [
          {
            name: { formattedName: 'Acme Support', firstName: 'Acme' },
            phones: [{ phone: '+919800000000', type: 'WORK', waId: '919800000000' }],
            emails: [{ email: 'help@acme.test' }],
            org: { company: 'Acme Retail' },
          },
        ],
      }),
    ).toEqual({
      ...envelope,
      type: 'contacts',
      contacts: [
        {
          name: { formatted_name: 'Acme Support', first_name: 'Acme' },
          phones: [{ phone: '+919800000000', type: 'WORK', wa_id: '919800000000' }],
          emails: [{ email: 'help@acme.test' }],
          org: { company: 'Acme Retail' },
        },
      ],
    });
  });

  it('sends a draft flow message with navigate payload', async () => {
    expect(
      await sentBody({
        kind: 'flow',
        flowId: '1243586047183652',
        flowCta: 'Book now',
        flowToken: 'flow:row-1:abc',
        body: 'Book your fitting',
        header: 'Appointments',
        mode: 'draft',
        flowAction: 'navigate',
        screen: 'WELCOME',
        data: { store: 'Pune' },
      }),
    ).toEqual({
      ...envelope,
      type: 'interactive',
      interactive: {
        type: 'flow',
        header: { type: 'text', text: 'Appointments' },
        body: { text: 'Book your fitting' },
        action: {
          name: 'flow',
          parameters: {
            flow_message_version: '3',
            flow_token: 'flow:row-1:abc',
            flow_id: '1243586047183652',
            flow_cta: 'Book now',
            flow_action: 'navigate',
            mode: 'draft',
            flow_action_payload: { screen: 'WELCOME', data: { store: 'Pune' } },
          },
        },
      },
    });
  });
});
