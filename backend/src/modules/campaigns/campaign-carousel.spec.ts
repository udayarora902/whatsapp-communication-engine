import { validateTemplateParameters } from '../templates/template-variables';
import { assertCardHeaderKeys, carouselHeaderKeys } from './campaign-carousel';
import { buildTemplateComponents, renderVariables } from './campaign-rendering';

const card = (format: string, body: string, url?: string) => ({
  components: [
    { type: 'HEADER', format },
    { type: 'BODY', text: body },
    {
      type: 'BUTTONS',
      buttons: [
        { type: 'QUICK_REPLY', text: 'More' },
        url ? { type: 'URL', text: 'Buy', url } : { type: 'QUICK_REPLY', text: 'Later' },
      ],
    },
  ],
});

const components = [
  { type: 'BODY', text: 'Hi {{1}}, picks for you' },
  {
    type: 'CAROUSEL',
    cards: [
      card('IMAGE', '{{1}} at {{2}} off', 'https://shop.example.com/p/{{1}}'),
      card('IMAGE', 'Only {{1}}', 'https://shop.example.com/p/{{1}}'),
    ],
  },
];

const mapping = {
  '1': '{{customer.first_name}}',
  'card.0.body.1': 'Sneakers',
  'card.0.body.2': '{{customer.attributes.discount}}%',
  'card.0.button.1.1': 'sku-1',
  'card.0.header': 'org-1/campaigns/a.jpg',
  'card.1.body.1': 'Boots',
  'card.1.button.1.1': 'sku-2',
  'card.1.header': 'org-1/campaigns/b.jpg',
};

describe('campaign carousel rendering', () => {
  const rendered = renderVariables(mapping, {
    customer: { first_name: 'Asha', attributes: { discount: 20 } },
  });
  const cardMediaUrls = { 0: 'https://cdn/a.jpg?sig', 1: 'https://cdn/b.jpg?sig' };

  it('fills card bodies, url buttons and header media from the mapping', () => {
    const built = buildTemplateComponents({
      components,
      variables: [],
      rendered,
      mapping,
      cardMediaUrls,
    });
    expect(built[0]).toEqual({ type: 'body', parameters: [{ type: 'text', value: 'Asha' }] });
    expect(built[1]).toEqual({
      type: 'carousel',
      parameters: [],
      cards: [
        {
          cardIndex: 0,
          components: [
            { type: 'header', parameters: [{ type: 'image', value: 'https://cdn/a.jpg?sig' }] },
            {
              type: 'body',
              parameters: [
                { type: 'text', value: 'Sneakers' },
                { type: 'text', value: '20%' },
              ],
            },
            {
              type: 'button',
              subType: 'url',
              index: 1,
              parameters: [{ type: 'text', value: 'sku-1' }],
            },
          ],
        },
        {
          cardIndex: 1,
          components: [
            { type: 'header', parameters: [{ type: 'image', value: 'https://cdn/b.jpg?sig' }] },
            { type: 'body', parameters: [{ type: 'text', value: 'Boots' }] },
            {
              type: 'button',
              subType: 'url',
              index: 1,
              parameters: [{ type: 'text', value: 'sku-2' }],
            },
          ],
        },
      ],
    });
    expect(validateTemplateParameters(components, built)).toEqual({ ok: true, errors: [] });
  });

  it('leaves a header without a signed URL out so the send validator rejects it', () => {
    const built = buildTemplateComponents({
      components,
      variables: [],
      rendered,
      mapping,
      cardMediaUrls: { 0: 'https://cdn/a.jpg?sig' },
    });
    expect(validateTemplateParameters(components, built).errors).toEqual([
      'Carousel card 1 header expects one image parameter',
    ]);
  });

  it('only signs header keys of cards that take media', () => {
    const keys = carouselHeaderKeys(components, {
      ...mapping,
      'card.5.header': 'org-1/other.jpg',
      'card.1.header': '  ',
    });
    expect([...keys]).toEqual([[0, 'org-1/campaigns/a.jpg']]);
    expect(carouselHeaderKeys([{ type: 'BODY', text: 'x' }], mapping).size).toBe(0);
  });

  it('adds nothing for templates without a carousel', () => {
    const built = buildTemplateComponents({
      components: [{ type: 'BODY', text: 'Hello' }],
      variables: [],
      rendered: {},
      mapping: {},
    });
    expect(built).toEqual([]);
  });

  it('rejects card header keys outside the organization storage prefix', () => {
    expect(() => assertCardHeaderKeys('org-1', mapping)).not.toThrow();
    expect(() => assertCardHeaderKeys('org-1', undefined)).not.toThrow();
    expect(() => assertCardHeaderKeys('org-2', mapping)).toThrow('storage keys');
    expect(() => assertCardHeaderKeys('org-1', { 'card.0.header': 'https://x/y.jpg' })).toThrow();
  });
});
