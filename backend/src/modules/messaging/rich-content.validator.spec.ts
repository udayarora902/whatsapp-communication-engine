import { RichContent } from '../channels/providers/outbound-payload.types';
import { META_LIMITS, validateRichContent } from './rich-content.validator';

const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `row-${i}`, title: `Row ${i}` }));

describe('validateRichContent', () => {
  it('accepts messages within Meta limits', () => {
    const valid: RichContent[] = [
      { kind: 'buttons', body: 'Pick one', buttons: [{ id: 'a', title: 'Yes' }] },
      { kind: 'list', body: 'Menu', buttonText: 'Open', sections: [{ rows: rows(10) }] },
      { kind: 'cta_url', body: 'Track', displayText: 'Track order', url: 'https://acme.test/t' },
      { kind: 'product', catalogId: 'c', productRetailerId: 'SKU-1' },
      {
        kind: 'product_list',
        catalogId: 'c',
        header: 'Picks',
        body: 'For you',
        sections: [{ title: 'A', productRetailerIds: ['1', '2'] }],
      },
      { kind: 'catalog', body: 'Shop' },
      { kind: 'location_request', body: 'Where are you?' },
      { kind: 'reaction', messageId: 'm', emoji: '' },
      {
        kind: 'contacts',
        contacts: [{ name: { formattedName: 'Acme' }, phones: [{ phone: '1' }] }],
      },
      {
        kind: 'flow',
        flowId: 'f',
        flowCta: 'Book',
        flowToken: 't',
        body: 'Book now',
        flowAction: 'navigate',
        screen: 'WELCOME',
      },
    ];
    for (const content of valid) {
      expect(validateRichContent(content)).toEqual([]);
    }
  });

  it('enforces reply button count, title length and uniqueness', () => {
    const errors = validateRichContent({
      kind: 'buttons',
      body: 'Pick one',
      buttons: [
        { id: 'a', title: 'This title is far too long' },
        { id: 'a', title: 'Two' },
        { id: 'c', title: 'Three' },
        { id: 'd', title: 'Four' },
      ],
    });
    expect(errors).toEqual([
      `buttons must contain between 1 and ${META_LIMITS.buttons} reply buttons`,
      'buttons[0].title must be at most 20 characters (got 26)',
      'button id a is used more than once',
    ]);
  });

  it('enforces list section, row and text limits', () => {
    const errors = validateRichContent({
      kind: 'list',
      body: 'Menu',
      buttonText: 'Open the full menu now',
      sections: [
        { rows: rows(6) },
        {
          title: 'Second',
          rows: [...rows(5), { id: 'x', title: 'X', description: 'd'.repeat(80) }],
        },
      ],
    });
    expect(errors).toContain('buttonText must be at most 20 characters (got 22)');
    expect(errors).toContain('a list must contain between 1 and 10 rows in total (got 12)');
    expect(errors).toContain('sections[0].title is required');
    expect(errors).toContain(
      'sections[1].rows[5].description must be at most 72 characters (got 80)',
    );
    expect(errors).toContain('row id row-0 is used more than once');
  });

  it('checks cta urls, headers and multi product totals', () => {
    expect(
      validateRichContent({
        kind: 'cta_url',
        body: 'Go',
        displayText: 'Open',
        url: 'javascript:alert(1)',
        header: { type: 'image', url: 'http://insecure.test/x.png' },
      }),
    ).toEqual([
      'header.url must be a public https url for image headers',
      'url must be an absolute http or https url',
    ]);
    const sections = Array.from({ length: 11 }, (_, i) => ({
      title: `S${i}`,
      productRetailerIds: ['a', 'b', 'c'],
    }));
    const errors = validateRichContent({
      kind: 'product_list',
      catalogId: 'c',
      header: '',
      body: 'x',
      sections,
    });
    expect(errors).toEqual([
      'header is required',
      'sections must contain between 1 and 10 sections',
      'a multi product message holds at most 30 products (got 33)',
    ]);
  });

  it('requires a screen for navigate flows and a name for contact cards', () => {
    expect(
      validateRichContent({
        kind: 'flow',
        flowId: 'f',
        flowCta: 'A very long call to action',
        flowToken: 't',
        body: 'x',
        flowAction: 'navigate',
      }),
    ).toEqual([
      'flowCta must be at most 20 characters (got 26)',
      'screen is required when flowAction is navigate',
    ]);
    expect(
      validateRichContent({ kind: 'contacts', contacts: [{ name: { formattedName: '' } }] }),
    ).toEqual([
      'contacts[0].name.formattedName is required',
      'contacts[0] needs at least one phone or email',
    ]);
  });
});
