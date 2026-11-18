import { XmlElement, XmlNode } from './xml-parser';

export const EXC_C14N = 'http://www.w3.org/2001/10/xml-exc-c14n#';

export interface C14nOptions {
  // Prefixes from an InclusiveNamespaces PrefixList; "#default" stands for the default namespace.
  inclusivePrefixes?: readonly string[];
  // An element omitted with its subtree, used for the enveloped signature transform.
  exclude?: XmlElement;
}

function escapeText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r/g, '&#xD;');
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#x9;')
    .replace(/\n/g, '&#xA;')
    .replace(/\r/g, '&#xD;');
}

function compareCodePoints(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

// Exclusive XML Canonicalization 1.0 without comments over the subtree rooted at apex. The subtree
// is the complete node set (minus an optional excluded element), which is the only shape SAML
// signatures use: a same document reference to an element by ID, optionally with the enveloped
// signature transform.
//
// Namespace rendering follows the specification: a namespace node is emitted on an element when
// its prefix is visibly utilized by the element or one of its attributes, or is listed in the
// inclusive prefix list and in scope, and the nearest output ancestor has not already emitted the
// same prefix with the same URI. An empty default namespace is emitted as xmlns="" only to undo a
// non empty default rendered by an output ancestor.
export function canonicalize(apex: XmlElement, options: C14nOptions = {}): string {
  const inclusive = (options.inclusivePrefixes ?? []).map((p) => (p === '#default' ? '' : p));
  const out: string[] = [];
  renderElement(apex, new Map(), inclusive, options.exclude, out);
  return out.join('');
}

function namespacesToRender(
  element: XmlElement,
  rendered: Map<string, string>,
  inclusive: readonly string[],
): Array<[string, string]> {
  const candidates = new Set<string>([element.prefix]);
  for (const attr of element.attributes) {
    if (attr.prefix) {
      candidates.add(attr.prefix);
    }
  }
  for (const prefix of inclusive) {
    if (prefix === '' || element.inScope.has(prefix)) {
      candidates.add(prefix);
    }
  }
  const result: Array<[string, string]> = [];
  for (const prefix of candidates) {
    if (prefix === 'xml') {
      continue;
    }
    const uri = element.inScope.get(prefix) ?? '';
    const previous = rendered.get(prefix) ?? '';
    if (prefix !== '' && uri === '') {
      continue;
    }
    if (uri !== previous) {
      result.push([prefix, uri]);
    }
  }
  return result.sort((a, b) => compareCodePoints(a[0], b[0]));
}

function renderElement(
  element: XmlElement,
  rendered: Map<string, string>,
  inclusive: readonly string[],
  exclude: XmlElement | undefined,
  out: string[],
): void {
  const namespaces = namespacesToRender(element, rendered, inclusive);
  out.push('<', element.qname);
  for (const [prefix, uri] of namespaces) {
    out.push(prefix ? ` xmlns:${prefix}="` : ' xmlns="', escapeAttribute(uri), '"');
  }
  const attributes = [...element.attributes].sort(
    (a, b) =>
      compareCodePoints(a.namespaceUri, b.namespaceUri) ||
      compareCodePoints(a.localName, b.localName),
  );
  for (const attr of attributes) {
    out.push(' ', attr.qname, '="', escapeAttribute(attr.value), '"');
  }
  out.push('>');
  const next = namespaces.length > 0 ? new Map(rendered) : rendered;
  for (const [prefix, uri] of namespaces) {
    next.set(prefix, uri);
  }
  renderChildren(element.children, next, inclusive, exclude, out);
  out.push('</', element.qname, '>');
}

function renderChildren(
  children: XmlNode[],
  rendered: Map<string, string>,
  inclusive: readonly string[],
  exclude: XmlElement | undefined,
  out: string[],
): void {
  for (const child of children) {
    if (child.type === 'text') {
      out.push(escapeText(child.value));
    } else if (child !== exclude) {
      renderElement(child, rendered, inclusive, exclude, out);
    }
  }
}
