import { createHash, KeyObject, timingSafeEqual, verify } from 'node:crypto';
import { canonicalize, EXC_C14N } from './exc-c14n';
import { XmlElement } from './xml-parser';
import { attribute, childElements, NS, textContent } from './xml-query';

export const ALGORITHMS = {
  rsaSha256: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
  sha256: 'http://www.w3.org/2001/04/xmlenc#sha256',
  enveloped: 'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
  excC14n: EXC_C14N,
} as const;

const MIN_RSA_BITS = 2048;

export class SignatureInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignatureInvalidError';
  }
}

function only(parent: XmlElement, localName: string, required = true): XmlElement | null {
  const matches = childElements(parent, NS.dsig, localName);
  if (matches.length > 1 || (required && matches.length === 0)) {
    throw new SignatureInvalidError(`Expected exactly one ${localName}`);
  }
  return matches[0] ?? null;
}

function algorithmOf(element: XmlElement): string {
  return attribute(element, 'Algorithm') ?? '';
}

// PrefixList is a whitespace separated list of prefixes; "#default" names the default namespace.
function inclusivePrefixes(method: XmlElement): string[] {
  const list = childElements(method, EXC_C14N, 'InclusiveNamespaces');
  if (list.length > 1) {
    throw new SignatureInvalidError('Multiple InclusiveNamespaces elements');
  }
  const raw = list[0] ? (attribute(list[0], 'PrefixList') ?? '') : '';
  return raw.split(/\s+/).filter(Boolean);
}

function decodeBase64Strict(value: string, label: string): Buffer {
  const compact = value.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length % 4 !== 0) {
    throw new SignatureInvalidError(`${label} is not valid base64`);
  }
  return Buffer.from(compact, 'base64');
}

export function assertSigningKey(key: KeyObject): void {
  const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
  if (key.asymmetricKeyType !== 'rsa' || bits < MIN_RSA_BITS) {
    throw new SignatureInvalidError('The identity provider key must be RSA with 2048 bits or more');
  }
}

interface ParsedSignature {
  signature: XmlElement;
  signedInfo: XmlElement;
  signedInfoPrefixes: string[];
  referencePrefixes: string[];
  digest: Buffer;
  signatureValue: Buffer;
}

// Reads the one Signature that is a direct child of the signed element and checks that it uses
// exactly the algorithms and transforms accepted here: RSA-SHA256, SHA-256, a single same
// document Reference to the signed element's ID, enveloped signature then exclusive C14N.
function parseSignature(signed: XmlElement): ParsedSignature {
  const signatures = childElements(signed, NS.dsig, 'Signature');
  if (signatures.length !== 1) {
    throw new SignatureInvalidError('Expected exactly one Signature on the signed element');
  }
  const signature = signatures[0];
  if (childElements(signature, NS.dsig, 'Object').length > 0) {
    throw new SignatureInvalidError('Signature Object elements are not accepted');
  }
  const signedInfo = only(signature, 'SignedInfo') as XmlElement;
  const signatureValueEl = only(signature, 'SignatureValue') as XmlElement;
  const method = only(signedInfo, 'CanonicalizationMethod') as XmlElement;
  if (algorithmOf(method) !== ALGORITHMS.excC14n) {
    throw new SignatureInvalidError('Only exclusive canonicalization without comments is accepted');
  }
  if (algorithmOf(only(signedInfo, 'SignatureMethod') as XmlElement) !== ALGORITHMS.rsaSha256) {
    throw new SignatureInvalidError('Only RSA-SHA256 signatures are accepted');
  }
  const references = childElements(signedInfo, NS.dsig, 'Reference');
  if (references.length !== 1) {
    throw new SignatureInvalidError('Expected exactly one Reference');
  }
  const reference = references[0];
  const id = attribute(signed, 'ID');
  if (!id || attribute(reference, 'URI') !== `#${id}`) {
    throw new SignatureInvalidError('The Reference does not point at the signed element');
  }
  const transformsEl = only(reference, 'Transforms') as XmlElement;
  const transforms = childElements(transformsEl, NS.dsig, 'Transform');
  if (
    transforms.length !== 2 ||
    algorithmOf(transforms[0]) !== ALGORITHMS.enveloped ||
    algorithmOf(transforms[1]) !== ALGORITHMS.excC14n
  ) {
    throw new SignatureInvalidError('Transforms must be enveloped signature then exclusive C14N');
  }
  if (algorithmOf(only(reference, 'DigestMethod') as XmlElement) !== ALGORITHMS.sha256) {
    throw new SignatureInvalidError('Only SHA-256 digests are accepted');
  }
  const digest = decodeBase64Strict(
    textContent(only(reference, 'DigestValue') as XmlElement),
    'DigestValue',
  );
  return {
    signature,
    signedInfo,
    signedInfoPrefixes: inclusivePrefixes(method),
    referencePrefixes: inclusivePrefixes(transforms[1]),
    digest,
    signatureValue: decodeBase64Strict(textContent(signatureValueEl), 'SignatureValue'),
  };
}

// Verifies the enveloped signature of element with the configured key, or with any key of a list
// during a certificate rollover. The structure and digest checks do not depend on the key, so
// only the final RSA verification is tried per key. KeyInfo in the document is ignored on
// purpose: trusting an embedded certificate would let anyone sign.
export function verifyEnvelopedSignature(element: XmlElement, keys: KeyObject | KeyObject[]): void {
  const candidates = Array.isArray(keys) ? keys : [keys];
  if (candidates.length === 0) {
    throw new SignatureInvalidError('No trusted identity provider key is available');
  }
  candidates.forEach(assertSigningKey);
  const parsed = parseSignature(element);
  const canonical = canonicalize(element, {
    exclude: parsed.signature,
    inclusivePrefixes: parsed.referencePrefixes,
  });
  const actual = createHash('sha256').update(canonical, 'utf8').digest();
  if (parsed.digest.length !== actual.length || !timingSafeEqual(parsed.digest, actual)) {
    throw new SignatureInvalidError('Digest mismatch: the signed content was modified');
  }
  const signedInfo = Buffer.from(
    canonicalize(parsed.signedInfo, { inclusivePrefixes: parsed.signedInfoPrefixes }),
    'utf8',
  );
  if (!candidates.some((key) => verify('RSA-SHA256', signedInfo, key, parsed.signatureValue))) {
    throw new SignatureInvalidError('SignatureValue does not verify');
  }
}

export function hasSignature(element: XmlElement): boolean {
  return childElements(element, NS.dsig, 'Signature').length > 0;
}
