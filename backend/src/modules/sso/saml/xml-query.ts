import { XmlElement } from './xml-parser';

export const NS = {
  protocol: 'urn:oasis:names:tc:SAML:2.0:protocol',
  assertion: 'urn:oasis:names:tc:SAML:2.0:assertion',
  dsig: 'http://www.w3.org/2000/09/xmldsig#',
  metadata: 'urn:oasis:names:tc:SAML:2.0:metadata',
} as const;

export function childElements(parent: XmlElement, namespaceUri?: string, localName?: string) {
  const out: XmlElement[] = [];
  for (const child of parent.children) {
    if (child.type !== 'element') {
      continue;
    }
    if (namespaceUri !== undefined && child.namespaceUri !== namespaceUri) {
      continue;
    }
    if (localName !== undefined && child.localName !== localName) {
      continue;
    }
    out.push(child);
  }
  return out;
}

// Returns the only matching child, or null when there is none. More than one match is treated as
// malformed input by the caller, so it is reported through the error callback.
export function singleChild(
  parent: XmlElement,
  namespaceUri: string,
  localName: string,
  onMultiple: () => Error,
): XmlElement | null {
  const matches = childElements(parent, namespaceUri, localName);
  if (matches.length > 1) {
    throw onMultiple();
  }
  return matches[0] ?? null;
}

export function descendants(root: XmlElement): XmlElement[] {
  const out: XmlElement[] = [];
  const stack: XmlElement[] = [root];
  while (stack.length > 0) {
    const element = stack.pop() as XmlElement;
    out.push(element);
    for (let i = element.children.length - 1; i >= 0; i -= 1) {
      const child = element.children[i];
      if (child.type === 'element') {
        stack.push(child);
      }
    }
  }
  return out;
}

export function textContent(element: XmlElement): string {
  let text = '';
  for (const child of element.children) {
    text += child.type === 'text' ? child.value : textContent(child);
  }
  return text;
}

// Only unqualified attributes are looked up; SAML and XML-DSig define all of theirs that way.
export function attribute(element: XmlElement, localName: string): string | undefined {
  return element.attributes.find((a) => a.prefix === '' && a.localName === localName)?.value;
}
