import {
  buildTemplateComponents,
  buildTextBody,
  renderBodyPreview,
  renderVariables,
  templateVariableNames,
} from './campaign-rendering';

const context = {
  customer: { first_name: 'Asha', last_name: 'Rao', city: 'Pune' },
  order: { id: 'ORD-1', total: 1200 },
};

describe('campaign rendering', () => {
  it('renders handlebars expressions and passes literals through', () => {
    const rendered = renderVariables(
      {
        name: '{{customer.first_name}}',
        code: 'WELCOME10',
        total: '{{order.total}} INR',
        upper: '{{upper customer.city}}',
      },
      context,
    );
    expect(rendered).toEqual({ name: 'Asha', code: 'WELCOME10', total: '1200 INR', upper: 'PUNE' });
  });

  it('degrades missing paths and broken expressions to empty strings', () => {
    const rendered = renderVariables(
      { missing: '{{customer.nickname}}', broken: '{{#if}}', bad: 5 as never },
      context,
    );
    expect(rendered).toEqual({ missing: '', broken: '', bad: '' });
    expect(renderVariables(undefined, context)).toEqual({});
  });

  it('derives variable order from the template definition before falling back to the mapping', () => {
    expect(templateVariableNames(['b', 'a'], { a: '1', b: '2' })).toEqual(['b', 'a']);
    expect(templateVariableNames([{ name: 'x' }, { name: 'y' }], {})).toEqual(['x', 'y']);
    expect(templateVariableNames([], { a: '1', b: '2' })).toEqual(['a', 'b']);
    expect(templateVariableNames(null, { z: '1' })).toEqual(['z']);
  });

  it('builds body parameters in template order and a header media parameter from the signed url', () => {
    const components = buildTemplateComponents({
      components: [
        { type: 'HEADER', format: 'IMAGE' },
        { type: 'BODY', text: 'Hi {{1}}, use {{2}}' },
      ],
      variables: ['name', 'code'],
      rendered: { code: 'WELCOME10', name: 'Asha' },
      mapping: { code: 'WELCOME10', name: '{{customer.first_name}}' },
      mediaUrl: 'https://cdn.example.com/org/campaigns/banner.jpg?sig=abc',
    });
    expect(components).toEqual([
      {
        type: 'header',
        parameters: [
          { type: 'image', value: 'https://cdn.example.com/org/campaigns/banner.jpg?sig=abc' },
        ],
      },
      {
        type: 'body',
        parameters: [
          { type: 'text', value: 'Asha' },
          { type: 'text', value: 'WELCOME10' },
        ],
      },
    ]);
  });

  it('omits the header when the template header is text only or no media key is set', () => {
    const components = buildTemplateComponents({
      components: [
        { type: 'HEADER', format: 'TEXT', text: 'Offer' },
        { type: 'BODY', text: 'Hi {{1}}' },
      ],
      variables: ['name'],
      rendered: { name: 'Asha' },
      mapping: { name: 'x' },
      mediaUrl: 'https://x',
    });
    expect(components).toEqual([{ type: 'body', parameters: [{ type: 'text', value: 'Asha' }] }]);
  });

  it('reads the templates-variables shape and orders numeric placeholders positionally', () => {
    // Shape produced by extractTemplateVariables in src/modules/templates/template-variables.ts.
    const variables = [
      { component: 'header', name: '1' },
      { component: 'body', name: '2' },
      { component: 'body', name: '1' },
      { component: 'button', name: '1', index: 0 },
    ];
    expect(templateVariableNames(variables, {})).toEqual(['1', '2']);
    const components = buildTemplateComponents({
      components: [
        { type: 'HEADER', format: 'TEXT', text: 'Hi {{1}}' },
        { type: 'BODY', text: 'Code {{2}} for {{1}}' },
        { type: 'BUTTONS', buttons: [{ type: 'URL', url: 'https://x.com/{{1}}' }] },
      ],
      variables,
      rendered: { '1': 'Asha', '2': 'WELCOME10', 'header.1': 'Asha R', 'button.0.1': 'ORD-1' },
      mapping: {},
    });
    expect(components).toEqual([
      { type: 'header', parameters: [{ type: 'text', value: 'Asha R' }] },
      {
        type: 'body',
        parameters: [
          { type: 'text', value: 'Asha' },
          { type: 'text', value: 'WELCOME10' },
        ],
      },
      { type: 'button', subType: 'url', index: 0, parameters: [{ type: 'text', value: 'ORD-1' }] },
    ]);
  });

  it('skips the media header when the template has none or no url was resolved', () => {
    const components = buildTemplateComponents({
      components: [
        { type: 'HEADER', format: 'VIDEO' },
        { type: 'BODY', text: 'Hi' },
      ],
      variables: [],
      rendered: {},
      mapping: {},
      mediaUrl: null,
    });
    expect(components).toEqual([]);
  });

  it('sends no body parameters for a template whose body has no placeholders', () => {
    // An A/B variant without its own mapping inherits the campaign mapping written for another
    // template; the stored body decides which parameters are sent, not the mapping keys.
    const components = buildTemplateComponents({
      components: [
        { type: 'BODY', text: 'Did your order arrive on time?' },
        { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Yes' }] },
      ],
      variables: [],
      rendered: { 1: 'Asha', 'button.0.1': 'https://shop.example.com' },
      mapping: { 1: '{{customer.first_name}}', 'button.0.1': 'https://shop.example.com' },
    });
    expect(components).toEqual([]);
  });

  it('reads body placeholders from the components when variables were not stored', () => {
    const components = buildTemplateComponents({
      components: [{ type: 'BODY', text: 'Hi {{2}} and {{1}}' }],
      variables: [],
      rendered: { 1: 'one', 2: 'two', extra: 'x' },
      mapping: { 1: 'a', 2: 'b', extra: 'c' },
    });
    expect(components).toEqual([
      {
        type: 'body',
        parameters: [
          { type: 'text', value: 'one' },
          { type: 'text', value: 'two' },
        ],
      },
    ]);
  });

  it('previews the body with positional and named placeholders replaced', () => {
    const body = renderBodyPreview(
      [{ type: 'BODY', text: 'Hi {{1}}, your code is {{2}}. {{unknown}}' }],
      ['name', 'code'],
      { name: 'Asha', code: 'WELCOME10' },
      {},
    );
    expect(body).toBe('Hi Asha, your code is WELCOME10. {{unknown}}');
    expect(renderBodyPreview([], [], {}, {})).toBeNull();
  });

  it('builds a text body from the body key, then text, then all values', () => {
    expect(buildTextBody({ body: 'Hello', other: 'x' })).toBe('Hello');
    expect(buildTextBody({ text: 'Hi there' })).toBe('Hi there');
    expect(buildTextBody({ a: 'one', b: '', c: 'two' })).toBe('one two');
  });
});
