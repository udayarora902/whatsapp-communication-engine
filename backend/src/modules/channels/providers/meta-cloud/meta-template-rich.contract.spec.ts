import sendResponse from './fixtures/send-message.response.json';
import { MetaCloudProvider } from './meta-cloud.provider';
import { MetaGraphClient } from './meta-graph.client';
import { OutboundTemplateComponent } from '../provider.interface';

jest.mock('undici', () => ({ request: jest.fn() }));

const ctx = {
  channelId: 'chan-1',
  organizationId: 'org-1',
  externalId: '106540352242922',
  wabaId: '102290129340398',
  settings: {},
  credentials: { access_token: 'EAAG-test-token' },
};

async function templateBody(name: string, components: OutboundTemplateComponent[]) {
  const http = {
    requestJson: jest
      .fn()
      .mockResolvedValue({ status: 200, headers: {}, body: sendResponse, rawBody: '' }),
  };
  const config = { get: (key: string) => ({ 'meta.graphApiVersion': 'v21.0' })[key] };
  const provider = new MetaCloudProvider(
    new MetaGraphClient(http as never, config as never),
    config as never,
  );
  await provider.sendMessage(ctx, {
    type: 'template',
    to: '919811111111',
    name,
    language: 'en',
    components,
  });
  return (http.requestJson.mock.calls[0][1].body as { template: unknown }).template;
}

describe('Meta template request contract for newer template kinds', () => {
  it('sends a media carousel with per card header, body and button parameters', async () => {
    const template = await templateBody('winter_carousel', [
      { type: 'body', parameters: [{ type: 'text', value: 'Asha' }] },
      {
        type: 'carousel',
        parameters: [],
        cards: [0, 1].map((cardIndex) => ({
          cardIndex,
          components: [
            {
              type: 'header' as const,
              parameters: [{ type: 'image', value: `https://cdn.acme.test/card${cardIndex}.jpg` }],
            },
            { type: 'body' as const, parameters: [{ type: 'text', value: `SKU-${cardIndex}` }] },
            {
              type: 'button' as const,
              subType: 'quick_reply',
              index: 0,
              parameters: [{ type: 'payload', value: `more-${cardIndex}` }],
            },
            {
              type: 'button' as const,
              subType: 'url',
              index: 1,
              parameters: [{ type: 'text', value: `p/${cardIndex}` }],
            },
          ],
        })),
      },
    ]);
    expect(template).toEqual({
      name: 'winter_carousel',
      language: { code: 'en' },
      components: [
        { type: 'body', parameters: [{ type: 'text', text: 'Asha' }] },
        {
          type: 'carousel',
          cards: [0, 1].map((i) => ({
            card_index: i,
            components: [
              {
                type: 'header',
                parameters: [
                  { type: 'image', image: { link: `https://cdn.acme.test/card${i}.jpg` } },
                ],
              },
              { type: 'body', parameters: [{ type: 'text', text: `SKU-${i}` }] },
              {
                type: 'button',
                sub_type: 'quick_reply',
                index: '0',
                parameters: [{ type: 'payload', payload: `more-${i}` }],
              },
              {
                type: 'button',
                sub_type: 'url',
                index: '1',
                parameters: [{ type: 'text', text: `p/${i}` }],
              },
            ],
          })),
        },
      ],
    });
  });

  it('sends limited time offer and copy code parameters', async () => {
    const template = await templateBody('flash_sale', [
      { type: 'header', parameters: [{ type: 'image', value: 'https://cdn.acme.test/sale.jpg' }] },
      { type: 'body', parameters: [{ type: 'text', value: 'Asha' }] },
      {
        type: 'limited_time_offer',
        parameters: [{ type: 'limited_time_offer', value: '1767225600000' }],
      },
      {
        type: 'button',
        subType: 'copy_code',
        index: 0,
        parameters: [{ type: 'coupon_code', value: 'WINTER40' }],
      },
    ]);
    expect(template).toMatchObject({
      components: [
        {
          type: 'header',
          parameters: [{ type: 'image', image: { link: 'https://cdn.acme.test/sale.jpg' } }],
        },
        { type: 'body', parameters: [{ type: 'text', text: 'Asha' }] },
        {
          type: 'limited_time_offer',
          parameters: [
            {
              type: 'limited_time_offer',
              limited_time_offer: { expiration_time_ms: 1767225600000 },
            },
          ],
        },
        {
          type: 'button',
          sub_type: 'copy_code',
          index: '0',
          parameters: [{ type: 'coupon_code', coupon_code: 'WINTER40' }],
        },
      ],
    });
  });

  it('sends flow, catalog and multi product button actions', async () => {
    const template = await templateBody('shop_and_book', [
      {
        type: 'button',
        subType: 'flow',
        index: 0,
        parameters: [
          {
            type: 'action',
            value: '',
            action: { flowToken: 'flow:row-1:xyz', flowActionData: { store: 'Pune' } },
          },
        ],
      },
      {
        type: 'button',
        subType: 'catalog',
        index: 1,
        parameters: [
          { type: 'action', value: '', action: { thumbnailProductRetailerId: 'SKU-1' } },
        ],
      },
      {
        type: 'button',
        subType: 'mpm',
        index: 2,
        parameters: [
          {
            type: 'action',
            value: '',
            action: {
              thumbnailProductRetailerId: 'SKU-1',
              sections: [{ title: 'Picks', productRetailerIds: ['SKU-1', 'SKU-2'] }],
            },
          },
        ],
      },
    ]);
    expect((template as { components: unknown[] }).components).toEqual([
      {
        type: 'button',
        sub_type: 'flow',
        index: '0',
        parameters: [
          {
            type: 'action',
            action: { flow_token: 'flow:row-1:xyz', flow_action_data: { store: 'Pune' } },
          },
        ],
      },
      {
        type: 'button',
        sub_type: 'catalog',
        index: '1',
        parameters: [{ type: 'action', action: { thumbnail_product_retailer_id: 'SKU-1' } }],
      },
      {
        type: 'button',
        sub_type: 'mpm',
        index: '2',
        parameters: [
          {
            type: 'action',
            action: {
              thumbnail_product_retailer_id: 'SKU-1',
              sections: [
                {
                  title: 'Picks',
                  product_items: [
                    { product_retailer_id: 'SKU-1' },
                    { product_retailer_id: 'SKU-2' },
                  ],
                },
              ],
            },
          },
        ],
      },
    ]);
  });
});
