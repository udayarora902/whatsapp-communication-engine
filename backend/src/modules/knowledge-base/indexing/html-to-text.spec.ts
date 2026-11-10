import { decodeEntities, extractHtmlTitle, htmlToText } from './html-to-text';

describe('htmlToText', () => {
  it('strips scripts, styles and tags and decodes entities', () => {
    const html = `<html><head><title>Help &amp; FAQ</title><style>p{}</style></head>
      <body><script>alert(1)</script><h1>Returns</h1><p>Items can be returned within 30&nbsp;days.</p>
      <p>Use &quot;code&quot; &#169; &#x41;</p></body></html>`;
    const text = htmlToText(html);
    expect(text).not.toContain('alert');
    expect(text).not.toContain('<');
    expect(text).toContain('Returns\n\nItems can be returned within 30 days.');
    expect(text).toContain('Use "code" © A');
    expect(extractHtmlTitle(html)).toBe('Help & FAQ');
  });

  it('leaves unknown entities untouched', () => {
    expect(decodeEntities('a &unknown; b')).toBe('a &unknown; b');
  });
});
