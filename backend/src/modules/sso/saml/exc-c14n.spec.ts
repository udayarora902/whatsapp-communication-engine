import { canonicalize } from './exc-c14n';
import { parseXml, XmlElement, XmlRejectedError } from './xml-parser';
import { childElements } from './xml-query';

// Expected outputs were produced with libxml2 (xmllint --exc-c14n) on the same inputs.
const DOC = `<?xml version="1.0" encoding="UTF-8"?>
<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_r1" Version="2.0"   Destination="https://x/acs">
  <Assertion xmlns="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ID="_a1" Version="2.0">
    <AttributeValue xsi:type="xs:string">a&amp;b &lt;c&gt; "q" &#x41;&#10;</AttributeValue>
    <x:Foo xmlns:x="urn:x" xmlns="" b="2" a="1" x:z="3" attr="tab&#9;nl&#10;cr&#13;lit
eral"><Bar/></x:Foo>
    <y:E xmlns:y="urn:y" xmlns:unused="urn:unused"><y:F xmlns:y="urn:y">t</y:F><y:G xmlns:y="urn:y2"/></y:E>
  </Assertion>
</samlp:Response>`;

const DOC_C14N = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" Destination="https://x/acs" ID="_r1" Version="2.0">
  <Assertion xmlns="urn:oasis:names:tc:SAML:2.0:assertion" ID="_a1" Version="2.0">
    <AttributeValue xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="xs:string">a&amp;b &lt;c&gt; "q" A
</AttributeValue>
    <x:Foo xmlns:x="urn:x" a="1" attr="tab&#x9;nl&#xA;cr&#xD;lit eral" b="2" x:z="3"><Bar xmlns=""></Bar></x:Foo>
    <y:E xmlns:y="urn:y"><y:F>t</y:F><y:G xmlns:y="urn:y2"></y:G></y:E>
  </Assertion>
</samlp:Response>`;

function first(parent: XmlElement, localName: string): XmlElement {
  return childElements(parent, undefined, localName)[0];
}

describe('exclusive canonicalization', () => {
  it('matches libxml2 for a whole document', () => {
    expect(canonicalize(parseXml(DOC))).toBe(DOC_C14N);
  });

  it('matches libxml2 for default namespace undeclarations and attribute ordering', () => {
    const doc =
      '<root xmlns="urn:d" xmlns:p="urn:p"><a xmlns=""><b xmlns="urn:d"><c p:k="v" xmlns:q="urn:q"' +
      ' q:j="w" z="1"/></b></a><p:x>  spaced  &gt; </p:x></root>';
    expect(canonicalize(parseXml(doc))).toBe(
      '<root xmlns="urn:d"><a xmlns=""><b xmlns="urn:d"><c xmlns:p="urn:p" xmlns:q="urn:q" z="1"' +
        ' p:k="v" q:j="w"></c></b></a><p:x xmlns:p="urn:p">  spaced  &gt; </p:x></root>',
    );
  });

  it('renders namespaces inherited from ancestors on a subtree apex', () => {
    const root = parseXml(DOC);
    const assertion = first(root, 'Assertion');
    expect(
      canonicalize(assertion).startsWith(
        '<Assertion xmlns="urn:oasis:names:tc:SAML:2.0:assertion" ID="_a1" Version="2.0">',
      ),
    ).toBe(true);
    const foo = first(assertion, 'Foo');
    expect(canonicalize(foo)).toBe(
      '<x:Foo xmlns:x="urn:x" a="1" attr="tab&#x9;nl&#xA;cr&#xD;lit eral" b="2" x:z="3"><Bar></Bar></x:Foo>',
    );
  });

  it('honours an inclusive prefix list for prefixes used only inside values', () => {
    const root = parseXml(DOC);
    const assertion = first(root, 'Assertion');
    expect(canonicalize(assertion, { inclusivePrefixes: ['xs'] })).toContain(
      '<Assertion xmlns="urn:oasis:names:tc:SAML:2.0:assertion" xmlns:xs="http://www.w3.org/2001/XMLSchema" ID="_a1"',
    );
  });

  it('omits an excluded element and its subtree but keeps surrounding text', () => {
    const root = parseXml('<a xmlns="urn:a"><b/> <sig><c/></sig> <d/></a>');
    const sig = first(root, 'sig');
    expect(canonicalize(root, { exclude: sig })).toBe('<a xmlns="urn:a"><b></b>  <d></d></a>');
  });

  it('normalizes line endings before canonicalization', () => {
    expect(canonicalize(parseXml('<a>x\r\ny\rz</a>'))).toBe('<a>x\ny\nz</a>');
  });
});

describe('restricted XML parser', () => {
  it.each([
    ['a DOCTYPE', '<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>'],
    ['a comment', '<a><!-- c --></a>'],
    ['a comment inside text', '<a>user@example.com<!---->.evil.com</a>'],
    ['CDATA', '<a><![CDATA[x]]></a>'],
    ['a processing instruction', '<a><?pi x?></a>'],
    ['an unknown entity', '<a>&nbsp;</a>'],
    ['an undeclared prefix', '<p:a/>'],
    ['duplicate attributes', '<a x="1" x="2"/>'],
    ['mismatched tags', '<a><b></a></b>'],
    ['two roots', '<a/><b/>'],
    ['a non UTF-8 encoding', '<?xml version="1.0" encoding="ISO-8859-1"?><a/>'],
    ['an illegal character reference', '<a>&#0;</a>'],
    ['an unterminated document', '<a><b>'],
  ])('rejects %s', (_label, xml) => {
    expect(() => parseXml(xml)).toThrow(XmlRejectedError);
  });

  it('rejects documents that exceed the depth limit', () => {
    const deep = '<a>'.repeat(60) + '</a>'.repeat(60);
    expect(() => parseXml(deep)).toThrow(XmlRejectedError);
  });
});
