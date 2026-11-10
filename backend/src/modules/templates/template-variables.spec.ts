import {
  assertTemplateComponentsShape,
  extractTemplateVariables,
  validateTemplateParameters,
} from './template-variables';

const components = [
  { type: 'HEADER', format: 'TEXT', text: 'Order {{1}}' },
  { type: 'BODY', text: 'Hi {{1}}, your order {{2}} ships on {{3}}.' },
  { type: 'FOOTER', text: 'Reply STOP to opt out' },
  {
    type: 'BUTTONS',
    buttons: [
      { type: 'QUICK_REPLY', text: 'Track' },
      { type: 'URL', text: 'View', url: 'https://shop.example/orders/{{1}}' },
    ],
  },
];

describe('extractTemplateVariables', () => {
  it('collects header, body and dynamic url button variables', () => {
    expect(extractTemplateVariables(components)).toEqual([
      { component: 'header', name: '1' },
      { component: 'body', name: '1' },
      { component: 'body', name: '2' },
      { component: 'body', name: '3' },
      { component: 'button', name: '1', index: 1 },
    ]);
  });

  it('ignores malformed input', () => {
    expect(extractTemplateVariables(null)).toEqual([]);
    expect(extractTemplateVariables([1, 'x', null])).toEqual([]);
  });
});

describe('validateTemplateParameters', () => {
  const text = (value: string) => ({ type: 'text' as const, value });

  it('accepts a complete parameter set', () => {
    const result = validateTemplateParameters(components, [
      { type: 'header', parameters: [text('A1')] },
      { type: 'body', parameters: [text('Uday'), text('A1'), text('Monday')] },
      { type: 'button', subType: 'url', index: 1, parameters: [text('A1')] },
    ]);
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it('reports a body count mismatch', () => {
    const result = validateTemplateParameters(components, [
      { type: 'header', parameters: [text('A1')] },
      { type: 'body', parameters: [text('Uday')] },
      { type: 'button', index: 1, parameters: [text('A1')] },
    ]);
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatch(/Body expects 3/);
  });

  it('requires a media header parameter of the right type', () => {
    const media = [
      { type: 'HEADER', format: 'IMAGE' },
      { type: 'BODY', text: 'Hello' },
    ];
    expect(validateTemplateParameters(media, []).errors).toEqual([
      'Header expects exactly one image parameter',
    ]);
    expect(
      validateTemplateParameters(media, [
        { type: 'header', parameters: [{ type: 'image', value: 'https://x/y.jpg' }] },
      ]).ok,
    ).toBe(true);
  });

  it('rejects parameters for a template without variables', () => {
    const plain = [{ type: 'BODY', text: 'Thanks for your order' }];
    expect(validateTemplateParameters(plain, undefined).ok).toBe(true);
    expect(validateTemplateParameters(plain, [{ type: 'body', parameters: [text('x')] }]).ok).toBe(
      false,
    );
  });

  it('flags missing dynamic url button parameters and unknown button indexes', () => {
    const result = validateTemplateParameters(components, [
      { type: 'header', parameters: [text('A1')] },
      { type: 'body', parameters: [text('a'), text('b'), text('c')] },
      { type: 'button', index: 5, parameters: [text('x')] },
    ]);
    expect(result.errors).toContain('Button 1 expects 1 url parameter(s)');
    expect(result.errors).toContain('Button index 5 does not exist on this template');
  });
});

describe('assertTemplateComponentsShape', () => {
  it('requires exactly one body', () => {
    expect(assertTemplateComponentsShape([])).toEqual(['components must be a non empty array']);
    expect(assertTemplateComponentsShape([{ type: 'FOOTER', text: 'x' }])).toEqual([
      'exactly one BODY component is required',
    ]);
    expect(assertTemplateComponentsShape([{ type: 'BODY', text: 'ok' }])).toEqual([]);
  });
});
