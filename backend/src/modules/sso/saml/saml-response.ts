import { KeyObject } from 'node:crypto';
import { SamlValidationError } from './saml-errors';
import {
  checkConditions,
  checkSubject,
  parseInstant,
  pickEmail,
  pickFullName,
  readAttributes,
} from './saml-subject';
import { hasSignature, SignatureInvalidError, verifyEnvelopedSignature } from './xml-dsig';
import { parseXml, XmlElement, XmlRejectedError } from './xml-parser';
import { attribute, childElements, descendants, NS, textContent } from './xml-query';

export const MAX_SAML_RESPONSE_BYTES = 256 * 1024;
const SUCCESS = 'urn:oasis:names:tc:SAML:2.0:status:Success';

export interface SamlValidationContext {
  idpEntityId: string;
  spEntityId: string;
  acsUrl: string;
  // One trusted key, or every unexpired key of the connection during a certificate rollover.
  key: KeyObject | KeyObject[];
  wantAssertionsSigned: boolean;
  emailAttribute?: string;
  nowMs?: number;
  skewSeconds?: number;
}

export interface SamlAssertionResult {
  responseId: string;
  assertionId: string;
  inResponseTo: string;
  nameId: string;
  nameIdFormat?: string;
  email: string;
  fullName?: string;
  expiresAtMs: number;
}

function parse(xml: string): XmlElement {
  try {
    return parseXml(xml);
  } catch (error) {
    if (error instanceof XmlRejectedError) {
      throw new SamlValidationError('MALFORMED', error.message);
    }
    throw error;
  }
}

// Structural defenses against signature wrapping: the root is the Response, IDs are unique across
// the whole document, there is exactly one Assertion and it is a direct child of the Response,
// and no encrypted assertions are present. Everything later is read from that single element.
function locateAssertion(root: XmlElement): XmlElement {
  if (root.namespaceUri !== NS.protocol || root.localName !== 'Response') {
    throw new SamlValidationError('MALFORMED', 'The document is not a SAML Response');
  }
  const all = descendants(root);
  const ids = new Set<string>();
  for (const element of all) {
    for (const attr of element.attributes) {
      if (attr.localName.toLowerCase() !== 'id') {
        continue;
      }
      if (ids.has(attr.value)) {
        throw new SamlValidationError('MALFORMED', 'Duplicate ID values are rejected');
      }
      ids.add(attr.value);
    }
  }
  if (all.some((e) => e.localName === 'EncryptedAssertion')) {
    throw new SamlValidationError('MALFORMED', 'Encrypted assertions are not supported');
  }
  const assertions = all.filter(
    (e) => e.namespaceUri === NS.assertion && e.localName === 'Assertion',
  );
  if (assertions.length !== 1 || assertions[0].parent !== root) {
    throw new SamlValidationError('MALFORMED', 'Expected exactly one Assertion in the Response');
  }
  return assertions[0];
}

function verifySignatures(root: XmlElement, assertion: XmlElement, ctx: SamlValidationContext) {
  const assertionSigned = hasSignature(assertion);
  const responseSigned = hasSignature(root);
  if (!assertionSigned && (ctx.wantAssertionsSigned || !responseSigned)) {
    throw new SamlValidationError('UNSIGNED', 'The assertion is not signed');
  }
  try {
    if (assertionSigned) {
      verifyEnvelopedSignature(assertion, ctx.key);
    }
    // A Response signature that is present must also be valid, even when the assertion is signed.
    if (responseSigned) {
      verifyEnvelopedSignature(root, ctx.key);
    }
  } catch (error) {
    if (error instanceof SignatureInvalidError) {
      throw new SamlValidationError('SIGNATURE_INVALID', error.message);
    }
    throw error;
  }
}

function checkIssuer(element: XmlElement, expected: string, required: boolean): void {
  const issuers = childElements(element, NS.assertion, 'Issuer');
  if (issuers.length > 1 || (required && issuers.length === 0)) {
    throw new SamlValidationError('ISSUER_MISMATCH', 'Expected exactly one Issuer');
  }
  if (issuers.length === 1 && textContent(issuers[0]).trim() !== expected) {
    throw new SamlValidationError('ISSUER_MISMATCH', 'The issuer is not the configured IdP');
  }
}

function checkResponseEnvelope(root: XmlElement, ctx: SamlValidationContext): string {
  if (attribute(root, 'Version') !== '2.0') {
    throw new SamlValidationError('MALFORMED', 'Only SAML 2.0 responses are accepted');
  }
  const destination = attribute(root, 'Destination');
  if (destination !== undefined && destination !== ctx.acsUrl) {
    throw new SamlValidationError('DESTINATION_MISMATCH', 'The response names another destination');
  }
  const status = childElements(root, NS.protocol, 'Status')[0];
  const code = status ? childElements(status, NS.protocol, 'StatusCode')[0] : undefined;
  if (!code || attribute(code, 'Value') !== SUCCESS) {
    throw new SamlValidationError('STATUS_NOT_SUCCESS', 'The identity provider reported a failure');
  }
  const inResponseTo = attribute(root, 'InResponseTo');
  if (!inResponseTo) {
    throw new SamlValidationError(
      'IN_RESPONSE_TO_MISMATCH',
      'Unsolicited responses are not accepted',
    );
  }
  checkIssuer(root, ctx.idpEntityId, false);
  return inResponseTo;
}

// Validates a decoded SAMLResponse document. The caller still has to check that inResponseTo is
// an outstanding request of this connection and consume it, which provides replay protection.
export function validateSamlResponse(xml: string, ctx: SamlValidationContext): SamlAssertionResult {
  if (Buffer.byteLength(xml, 'utf8') > MAX_SAML_RESPONSE_BYTES) {
    throw new SamlValidationError('MALFORMED', 'The response is too large');
  }
  const root = parse(xml);
  const assertion = locateAssertion(root);
  verifySignatures(root, assertion, ctx);
  const inResponseTo = checkResponseEnvelope(root, ctx);
  if (attribute(assertion, 'Version') !== '2.0') {
    throw new SamlValidationError('MALFORMED', 'Only SAML 2.0 assertions are accepted');
  }
  checkIssuer(assertion, ctx.idpEntityId, true);
  const nowMs = ctx.nowMs ?? Date.now();
  const skewMs = (ctx.skewSeconds ?? 120) * 1000;
  const issueInstant = parseInstant(attribute(assertion, 'IssueInstant'), 'IssueInstant');
  if (issueInstant === undefined || issueInstant > nowMs + skewMs) {
    throw new SamlValidationError('NOT_YET_VALID', 'The assertion was issued in the future');
  }
  const expectations = {
    spEntityId: ctx.spEntityId,
    acsUrl: ctx.acsUrl,
    inResponseTo,
    nowMs,
    skewMs,
  };
  const conditionsEnd = checkConditions(assertion, expectations);
  const subject = checkSubject(assertion, expectations);
  if (childElements(assertion, NS.assertion, 'AuthnStatement').length === 0) {
    throw new SamlValidationError('MALFORMED', 'The assertion has no AuthnStatement');
  }
  const attributes = readAttributes(assertion);
  return {
    responseId: attribute(root, 'ID') ?? '',
    assertionId: attribute(assertion, 'ID') ?? '',
    inResponseTo,
    nameId: subject.nameId,
    nameIdFormat: subject.nameIdFormat,
    email: pickEmail(attributes, subject, ctx.emailAttribute),
    fullName: pickFullName(attributes),
    expiresAtMs: Math.min(conditionsEnd, subject.expiresAtMs ?? conditionsEnd),
  };
}
