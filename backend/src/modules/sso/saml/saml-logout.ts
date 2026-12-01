import { KeyObject } from 'node:crypto';
import { SamlValidationError } from './saml-errors';
import { parseInstant } from './saml-subject';
import { encodeRedirectMessage, escapeXml, newSamlId } from './saml-request';
import { hasSignature, SignatureInvalidError, verifyEnvelopedSignature } from './xml-dsig';
import { parseXml, XmlElement, XmlRejectedError } from './xml-parser';
import { attribute, childElements, descendants, NS, textContent } from './xml-query';

const SUCCESS = 'urn:oasis:names:tc:SAML:2.0:status:Success';
export const MAX_LOGOUT_RESPONSE_BYTES = 64 * 1024;

export interface LogoutRequestInput {
  spEntityId: string;
  idpSloUrl: string;
  nameId: string;
  requestId?: string;
  issueInstant?: Date;
}

export interface LogoutRequestResult {
  requestId: string;
  xml: string;
  redirectUrl: string;
}

function instant(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// SP initiated LogoutRequest for the HTTP-Redirect binding: deflated, base64 and URL encoded like
// the AuthnRequest. It is unsigned, as AuthnRequestsSigned="false" in our metadata announces.
export function buildLogoutRequest(input: LogoutRequestInput): LogoutRequestResult {
  const requestId = input.requestId ?? newSamlId();
  const xml =
    '<samlp:LogoutRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"' +
    ' xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"' +
    ` ID="${escapeXml(requestId)}" Version="2.0"` +
    ` IssueInstant="${instant(input.issueInstant ?? new Date())}"` +
    ` Destination="${escapeXml(input.idpSloUrl)}">` +
    `<saml:Issuer>${escapeXml(input.spEntityId)}</saml:Issuer>` +
    `<saml:NameID>${escapeXml(input.nameId)}</saml:NameID>` +
    '</samlp:LogoutRequest>';
  const separator = input.idpSloUrl.includes('?') ? '&' : '?';
  const redirectUrl = `${input.idpSloUrl}${separator}SAMLRequest=${encodeRedirectMessage(xml)}`;
  return { requestId, xml, redirectUrl };
}

export interface LogoutResponseContext {
  idpEntityId: string;
  sloUrl: string;
  key: KeyObject | KeyObject[];
  nowMs?: number;
  skewSeconds?: number;
}

export interface LogoutResponseResult {
  inResponseTo: string;
  success: boolean;
  statusCode: string;
}

function parse(xml: string): XmlElement {
  if (Buffer.byteLength(xml, 'utf8') > MAX_LOGOUT_RESPONSE_BYTES) {
    throw new SamlValidationError('MALFORMED', 'The logout response is too large');
  }
  try {
    return parseXml(xml);
  } catch (error) {
    if (error instanceof XmlRejectedError) {
      throw new SamlValidationError('MALFORMED', error.message);
    }
    throw error;
  }
}

// Validates an IdP LogoutResponse with the same strict signature verifier as login responses.
// The signature over the whole response is mandatory because nothing else in it is signed. The
// caller still matches inResponseTo against an outstanding request of this connection.
export function validateLogoutResponse(
  xml: string,
  ctx: LogoutResponseContext,
): LogoutResponseResult {
  const root = parse(xml);
  if (root.namespaceUri !== NS.protocol || root.localName !== 'LogoutResponse') {
    throw new SamlValidationError('MALFORMED', 'The document is not a SAML LogoutResponse');
  }
  const ids = descendants(root).flatMap((e) =>
    e.attributes.filter((a) => a.localName.toLowerCase() === 'id').map((a) => a.value),
  );
  if (new Set(ids).size !== ids.length) {
    throw new SamlValidationError('MALFORMED', 'Duplicate ID values are rejected');
  }
  if (!hasSignature(root)) {
    throw new SamlValidationError('UNSIGNED', 'The logout response is not signed');
  }
  try {
    verifyEnvelopedSignature(root, ctx.key);
  } catch (error) {
    if (error instanceof SignatureInvalidError) {
      throw new SamlValidationError('SIGNATURE_INVALID', error.message);
    }
    throw error;
  }
  if (attribute(root, 'Version') !== '2.0') {
    throw new SamlValidationError('MALFORMED', 'Only SAML 2.0 responses are accepted');
  }
  const destination = attribute(root, 'Destination');
  if (destination !== undefined && destination !== ctx.sloUrl) {
    throw new SamlValidationError('DESTINATION_MISMATCH', 'The response names another destination');
  }
  const issuers = childElements(root, NS.assertion, 'Issuer');
  if (issuers.length !== 1 || textContent(issuers[0]).trim() !== ctx.idpEntityId) {
    throw new SamlValidationError('ISSUER_MISMATCH', 'The issuer is not the configured IdP');
  }
  const issued = parseInstant(attribute(root, 'IssueInstant'), 'IssueInstant');
  const skewMs = (ctx.skewSeconds ?? 120) * 1000;
  if (issued === undefined || issued > (ctx.nowMs ?? Date.now()) + skewMs) {
    throw new SamlValidationError('NOT_YET_VALID', 'The response was issued in the future');
  }
  const inResponseTo = attribute(root, 'InResponseTo');
  if (!inResponseTo) {
    throw new SamlValidationError('IN_RESPONSE_TO_MISMATCH', 'Unsolicited logout responses');
  }
  const status = childElements(root, NS.protocol, 'Status')[0];
  const code = status ? childElements(status, NS.protocol, 'StatusCode')[0] : undefined;
  const statusCode = (code && attribute(code, 'Value')) ?? '';
  return { inResponseTo, success: statusCode === SUCCESS, statusCode };
}
