import { randomBytes } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

export interface SpEndpoints {
  spEntityId: string;
  acsUrl: string;
}

export interface AuthnRequestInput extends SpEndpoints {
  idpSsoUrl: string;
  relayState: string;
  requestId?: string;
  issueInstant?: Date;
}

export interface AuthnRequestResult {
  requestId: string;
  xml: string;
  redirectUrl: string;
}

// Escapes text and attribute content for the documents built here. Values come from validated
// configuration, but escaping keeps the output well formed whatever they contain.
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// SAML IDs must be valid xs:ID values, so they cannot start with a digit.
export function newSamlId(): string {
  return `_${randomBytes(20).toString('hex')}`;
}

export function buildAuthnRequestXml(input: AuthnRequestInput & { requestId: string }): string {
  const instant = (input.issueInstant ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return (
    '<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"' +
    ' xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion"' +
    ` ID="${escapeXml(input.requestId)}" Version="2.0" IssueInstant="${instant}"` +
    ` Destination="${escapeXml(input.idpSsoUrl)}"` +
    ` AssertionConsumerServiceURL="${escapeXml(input.acsUrl)}"` +
    ' ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST">' +
    `<saml:Issuer>${escapeXml(input.spEntityId)}</saml:Issuer>` +
    '<samlp:NameIDPolicy Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress"' +
    ' AllowCreate="true"/>' +
    '</samlp:AuthnRequest>'
  );
}

// HTTP-Redirect binding: raw DEFLATE, then base64, then URL encoding of the query parameter.
export function encodeRedirectMessage(xml: string): string {
  return encodeURIComponent(deflateRawSync(Buffer.from(xml, 'utf8')).toString('base64'));
}

export function decodeRedirectMessage(encoded: string): string {
  return inflateRawSync(Buffer.from(decodeURIComponent(encoded), 'base64')).toString('utf8');
}

export function buildAuthnRequest(input: AuthnRequestInput): AuthnRequestResult {
  const requestId = input.requestId ?? newSamlId();
  const xml = buildAuthnRequestXml({ ...input, requestId });
  const separator = input.idpSsoUrl.includes('?') ? '&' : '?';
  const redirectUrl =
    `${input.idpSsoUrl}${separator}SAMLRequest=${encodeRedirectMessage(xml)}` +
    `&RelayState=${encodeURIComponent(input.relayState)}`;
  return { requestId, xml, redirectUrl };
}

// SingleLogoutService is listed only when the connection has an IdP logout URL. Schema order puts
// it before NameIDFormat and AssertionConsumerService.
export function buildSpMetadata(endpoints: SpEndpoints & { sloUrl?: string }): string {
  const slo = endpoints.sloUrl
    ? '<md:SingleLogoutService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"' +
      ` Location="${escapeXml(endpoints.sloUrl)}"/>`
    : '';
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata"' +
    ` entityID="${escapeXml(endpoints.spEntityId)}">` +
    '<md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true"' +
    ' protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">' +
    slo +
    '<md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat>' +
    '<md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"' +
    ` Location="${escapeXml(endpoints.acsUrl)}" index="0" isDefault="true"/>` +
    '</md:SPSSODescriptor></md:EntityDescriptor>\n'
  );
}
