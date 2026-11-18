// A deliberately small XML parser for SAML responses. It accepts the subset of XML that identity
// providers emit and rejects everything else outright: DOCTYPE and entity declarations, comments,
// CDATA sections, processing instructions after the XML declaration, non ASCII names and entity
// references other than the five predefined ones and numeric character references. Rejecting
// these constructs removes the inputs that make XML signature verification ambiguous (comment
// truncation of NameID values, entity expansion, DTD defined ID attributes).

import { Cursor, decodeEntities, splitName, XmlRejectedError } from './xml-lexer';

export { XmlRejectedError };

export const XML_NAMESPACE = 'http://www.w3.org/XML/1998/namespace';

export interface XmlAttribute {
  qname: string;
  prefix: string;
  localName: string;
  namespaceUri: string;
  value: string;
}

export interface XmlText {
  type: 'text';
  value: string;
}

export interface XmlElement {
  type: 'element';
  qname: string;
  prefix: string;
  localName: string;
  namespaceUri: string;
  attributes: XmlAttribute[];
  // Namespaces in scope for this element, including inherited ones. The empty key is the default
  // namespace; an empty value means no default namespace.
  inScope: Map<string, string>;
  children: XmlNode[];
  parent: XmlElement | null;
}

export type XmlNode = XmlElement | XmlText;

export interface XmlParseLimits {
  maxDepth: number;
  maxElements: number;
}

const DEFAULT_LIMITS: XmlParseLimits = { maxDepth: 48, maxElements: 4000 };
interface RawAttribute {
  qname: string;
  value: string;
}

function readAttributes(cursor: Cursor): { attrs: RawAttribute[]; selfClosing: boolean } {
  const attrs: RawAttribute[] = [];
  for (;;) {
    const before = cursor.pos;
    cursor.skipWhitespace();
    if (cursor.startsWith('/>')) {
      cursor.pos += 2;
      return { attrs, selfClosing: true };
    }
    if (cursor.startsWith('>')) {
      cursor.pos += 1;
      return { attrs, selfClosing: false };
    }
    if (cursor.pos === before) {
      throw new XmlRejectedError(`Expected whitespace before attribute at offset ${cursor.pos}`);
    }
    const qname = cursor.readName();
    cursor.skipWhitespace();
    cursor.expect('=');
    cursor.skipWhitespace();
    const quote = cursor.text[cursor.pos];
    if (quote !== '"' && quote !== "'") {
      throw new XmlRejectedError('Attribute values must be quoted');
    }
    const end = cursor.text.indexOf(quote, cursor.pos + 1);
    if (end === -1) {
      throw new XmlRejectedError('Unterminated attribute value');
    }
    const rawValue = cursor.text.slice(cursor.pos + 1, end);
    if (rawValue.includes('<')) {
      throw new XmlRejectedError('Attribute values must not contain "<"');
    }
    // Attribute value normalization from the XML specification: literal whitespace characters
    // become spaces before references are expanded.
    attrs.push({ qname, value: decodeEntities(rawValue.replace(/[\t\n]/g, ' ')) });
    cursor.pos = end + 1;
  }
}

function buildElement(
  qname: string,
  rawAttrs: RawAttribute[],
  parent: XmlElement | null,
): XmlElement {
  const inScope = new Map(parent ? parent.inScope : [['xml', XML_NAMESPACE]]);
  const plain: RawAttribute[] = [];
  const seen = new Set<string>();
  for (const attr of rawAttrs) {
    if (seen.has(attr.qname)) {
      throw new XmlRejectedError(`Duplicate attribute ${attr.qname}`);
    }
    seen.add(attr.qname);
    if (attr.qname === 'xmlns') {
      inScope.set('', attr.value);
    } else if (attr.qname.startsWith('xmlns:')) {
      const prefix = attr.qname.slice(6);
      if (prefix === 'xmlns' || prefix === 'xml' || attr.value === '') {
        throw new XmlRejectedError(`Illegal namespace declaration ${attr.qname}`);
      }
      inScope.set(prefix, attr.value);
    } else {
      plain.push(attr);
    }
  }
  const { prefix, localName } = splitName(qname);
  const namespaceUri = inScope.get(prefix) ?? '';
  if (prefix && !inScope.has(prefix)) {
    throw new XmlRejectedError(`Undeclared namespace prefix ${prefix}`);
  }
  const expanded = new Set<string>();
  const attributes = plain.map((attr): XmlAttribute => {
    const parts = splitName(attr.qname);
    if (parts.prefix && !inScope.has(parts.prefix)) {
      throw new XmlRejectedError(`Undeclared namespace prefix ${parts.prefix}`);
    }
    const uri = parts.prefix ? (inScope.get(parts.prefix) as string) : '';
    const key = `${uri}|${parts.localName}`;
    if (expanded.has(key)) {
      throw new XmlRejectedError(`Duplicate expanded attribute name ${attr.qname}`);
    }
    expanded.add(key);
    return { qname: attr.qname, ...parts, namespaceUri: uri, value: attr.value };
  });
  return {
    type: 'element',
    qname,
    prefix,
    localName,
    namespaceUri,
    attributes,
    inScope,
    children: [],
    parent,
  };
}

function rejectMarkupDeclarations(cursor: Cursor): void {
  if (cursor.startsWith('<!DOCTYPE') || cursor.startsWith('<!ENTITY')) {
    throw new XmlRejectedError('DOCTYPE and entity declarations are rejected');
  }
  if (cursor.startsWith('<!--')) {
    throw new XmlRejectedError('Comments are rejected');
  }
  if (cursor.startsWith('<![CDATA[')) {
    throw new XmlRejectedError('CDATA sections are rejected');
  }
  if (cursor.startsWith('<!') || cursor.startsWith('<?')) {
    throw new XmlRejectedError('Markup declarations and processing instructions are rejected');
  }
}

function skipProlog(cursor: Cursor): void {
  if (cursor.startsWith('﻿')) {
    cursor.pos += 1;
  }
  const declaration = /^<\?xml\s[^?<>]*\?>/.exec(cursor.text.slice(cursor.pos, cursor.pos + 200));
  if (declaration) {
    const encoding = /encoding\s*=\s*["']([^"']+)["']/.exec(declaration[0]);
    if (encoding && encoding[1].toLowerCase() !== 'utf-8') {
      throw new XmlRejectedError('Only UTF-8 documents are accepted');
    }
    cursor.pos += declaration[0].length;
  }
  cursor.skipWhitespace();
}

// Parses a complete document and returns its root element. Line endings are normalized first, as
// an XML processor must do before canonicalization sees the content.
export function parseXml(input: string, limits: XmlParseLimits = DEFAULT_LIMITS): XmlElement {
  const cursor = new Cursor(input.replace(/\r\n?/g, '\n'));
  skipProlog(cursor);
  let root: XmlElement | null = null;
  let current: XmlElement | null = null;
  let depth = 0;
  let count = 0;
  while (cursor.pos < cursor.text.length) {
    if (!current) {
      cursor.skipWhitespace();
      if (cursor.pos >= cursor.text.length) {
        break;
      }
      if (root) {
        throw new XmlRejectedError('Content after the root element is rejected');
      }
    }
    if (cursor.startsWith('<')) {
      rejectMarkupDeclarations(cursor);
      if (cursor.startsWith('</')) {
        cursor.pos += 2;
        const name = cursor.readName();
        cursor.skipWhitespace();
        cursor.expect('>');
        if (!current || current.qname !== name) {
          throw new XmlRejectedError(`Mismatched closing tag ${name}`);
        }
        current = current.parent;
        depth -= 1;
        continue;
      }
      cursor.pos += 1;
      const qname = cursor.readName();
      const { attrs, selfClosing } = readAttributes(cursor);
      const element = buildElement(qname, attrs, current);
      count += 1;
      if (count > limits.maxElements || depth + 1 > limits.maxDepth) {
        throw new XmlRejectedError('Document exceeds the size limits');
      }
      if (current) {
        current.children.push(element);
      } else {
        root = element;
      }
      if (!selfClosing) {
        current = element;
        depth += 1;
      }
      continue;
    }
    if (!current) {
      throw new XmlRejectedError('Text outside the root element is rejected');
    }
    const next = cursor.text.indexOf('<', cursor.pos);
    const end = next === -1 ? cursor.text.length : next;
    const raw = cursor.text.slice(cursor.pos, end);
    if (raw.includes(']]>')) {
      throw new XmlRejectedError('The sequence "]]>" is not allowed in text');
    }
    current.children.push({ type: 'text', value: decodeEntities(raw) });
    cursor.pos = end;
  }
  if (!root || current) {
    throw new XmlRejectedError('The document is incomplete');
  }
  return root;
}
