import { assertTemplateComponentsShape } from './template-components.validator';
import { extractTemplateVariables, validateTemplateParameters } from './template-variables';

const card = (i: number) => ({
  components: [
    { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['h'] } },
    { type: 'BODY', text: `Card ${i} for {{1}}` },
    {
      type: 'BUTTONS',
      buttons: [
        { type: 'QUICK_REPLY', text: 'More' },
        { type: 'URL', text: 'Buy', url: 'https://acme.test/p/{{1}}' },
      ],
    },
  ],
});

const carousel = [
  { type: 'BODY', text: 'Hi {{1}}, picks for you' },
  { type: 'CAROUSEL', cards: [card(0), card(1)] },
];

const offer = [
  { type: 'HEADER', format: 'IMAGE' },
  { type: 'LIMITED_TIME_OFFER', limited_time_offer: { text: 'Ends soon', has_expiration: true } },
  { type: 'BODY', text: 'Sale for {{1}}' },
  {
    type: 'BUTTONS',
    buttons: [
      { type: 'COPY_CODE', example: 'WINTER40' },
      { type: 'URL', text: 'Shop', url: 'https://acme.test/sale' },
    ],
  },
];

describe('template creation shapes', () => {
  it('accepts carousel, limited time offer, flow and catalog templates', () => {
    expect(assertTemplateComponentsShape(carousel)).toEqual([]);
    expect(assertTemplateComponentsShape(offer)).toEqual([]);
    expect(
      assertTemplateComponentsShape([
        { type: 'BODY', text: 'Book a slot' },
        {
          type: 'BUTTONS',
          buttons: [
            { type: 'FLOW', text: 'Book', flow_id: '1243586047183652', navigate_screen: 'WELCOME' },
          ],
        },
      ]),
    ).toEqual([]);
    expect(
      assertTemplateComponentsShape([
        { type: 'BODY', text: 'Browse' },
        { type: 'BUTTONS', buttons: [{ type: 'CATALOG', text: 'View catalog' }] },
      ]),
    ).toEqual([]);
  });

  it('explains invalid carousel, offer and button shapes', () => {
    const mixed = [
      { type: 'BODY', text: 'x' },
      { type: 'FOOTER', text: 'f' },
      {
        type: 'CAROUSEL',
        cards: [
          card(0),
          {
            components: [
              { type: 'HEADER', format: 'TEXT' },
              { type: 'BODY', text: 'b' },
            ],
          },
        ],
      },
    ];
    expect(assertTemplateComponentsShape(mixed)).toEqual([
      'CAROUSEL card 1 needs a HEADER with format IMAGE, VIDEO or PRODUCT',
      'CAROUSEL card 1 must have one or two buttons',
      'CAROUSEL card 1 must use the same header format and buttons as card 0',
      'CAROUSEL templates only allow a BODY next to the carousel',
    ]);
    expect(
      assertTemplateComponentsShape([
        { type: 'BODY', text: 'x' },
        { type: 'FOOTER', text: 'f' },
        { type: 'LIMITED_TIME_OFFER', limited_time_offer: { text: 'This text is too long' } },
        {
          type: 'BUTTONS',
          buttons: [
            { type: 'COPY_CODE', example: 'THIS-CODE-IS-TOO-LONG' },
            { type: 'COPY_CODE', example: 'OK' },
            { type: 'FLOW', text: 'Go' },
            { type: 'BOGUS', text: 'x' },
          ],
        },
      ]),
    ).toEqual([
      'BUTTONS[0] example coupon code is required and must be at most 15 characters',
      'BUTTONS[2] needs one of flow_id, flow_name or flow_json',
      'BUTTONS[3] has unsupported type BOGUS',
      'BUTTONS may contain at most one COPY_CODE button',
      'LIMITED_TIME_OFFER text is required and must be at most 16 characters',
      'LIMITED_TIME_OFFER templates cannot have a FOOTER',
    ]);
  });
});

describe('card level variables and send validation', () => {
  it('extracts card body and card button placeholders', () => {
    expect(extractTemplateVariables(carousel)).toEqual([
      { component: 'body', name: '1' },
      { component: 'card_body', name: '1', card: 0 },
      { component: 'card_button', name: '1', card: 0, index: 1 },
      { component: 'card_body', name: '1', card: 1 },
      { component: 'card_button', name: '1', card: 1, index: 1 },
    ]);
  });

  const text = (value: string) => ({ type: 'text' as const, value });
  const cardInput = (cardIndex: number) => ({
    cardIndex,
    components: [
      {
        type: 'header' as const,
        parameters: [{ type: 'image' as const, value: 'https://x/y.jpg' }],
      },
      { type: 'body' as const, parameters: [text('Asha')] },
      { type: 'button' as const, subType: 'url', index: 1, parameters: [text('p1')] },
    ],
  });

  it('validates carousel cards', () => {
    const body = { type: 'body' as const, parameters: [text('Asha')] };
    expect(
      validateTemplateParameters(carousel, [
        body,
        { type: 'carousel', parameters: [], cards: [cardInput(0), cardInput(1)] },
      ]),
    ).toEqual({ ok: true, errors: [] });
    const broken = cardInput(1);
    broken.components = broken.components.slice(1, 2);
    expect(
      validateTemplateParameters(carousel, [
        body,
        { type: 'carousel', parameters: [], cards: [cardInput(0), broken] },
      ]).errors,
    ).toEqual([
      'Carousel card 1 header expects one image parameter',
      'Carousel card 1 button 1 expects 1 url parameter(s)',
    ]);
    expect(validateTemplateParameters(carousel, [body]).errors).toEqual([
      'Carousel expects 2 card(s) but 0 were provided',
    ]);
  });

  it('requires offer expiry and coupon code parameters', () => {
    const header = {
      type: 'header' as const,
      parameters: [{ type: 'image' as const, value: 'u' }],
    };
    const body = { type: 'body' as const, parameters: [text('Asha')] };
    expect(validateTemplateParameters(offer, [header, body]).errors).toEqual([
      'Limited time offer expects one limited_time_offer parameter with expiry in ms',
      'Button 0 expects a coupon_code parameter',
    ]);
    expect(
      validateTemplateParameters(offer, [
        header,
        body,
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
      ]).ok,
    ).toBe(true);
  });

  it('requires actions for catalog and multi product buttons', () => {
    const mpm = [
      { type: 'BODY', text: 'Picks' },
      { type: 'BUTTONS', buttons: [{ type: 'MPM', text: 'View items' }] },
    ];
    expect(validateTemplateParameters(mpm, []).errors).toEqual([
      'Button 0 expects an action parameter',
    ]);
    expect(
      validateTemplateParameters(mpm, [
        {
          type: 'button',
          subType: 'mpm',
          index: 0,
          parameters: [{ type: 'action', value: '', action: { thumbnailProductRetailerId: 'S1' } }],
        },
      ]).errors,
    ).toEqual(['Button 0 expects thumbnailProductRetailerId and sections']);
  });
});
