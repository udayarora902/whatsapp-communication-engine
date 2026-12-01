import { createHash, KeyObject, sign } from 'node:crypto';
import { canonicalize } from '../exc-c14n';
import { escapeXml } from '../saml-request';
import { ALGORITHMS } from '../xml-dsig';
import { parseXml, XmlElement } from '../xml-parser';
import { attribute, descendants, NS } from '../xml-query';

// Builds and signs SAML responses for unit and end to end tests. It uses the production
// canonicalizer, so it proves self consistency; the frozen fixture covers interoperability.

export interface TestResponseOptions {
  idpEntityId: string;
  spEntityId: string;
  acsUrl: string;
  inResponseTo: string;
  email: string;
  nameId?: string;
  assertionId?: string;
  responseId?: string;
  issueInstant?: Date;
  notBefore?: Date;
  notOnOrAfter?: Date;
  audience?: string;
  recipient?: string;
  issuer?: string;
  fullName?: string;
}

export const SIGNATURE_MARKER = '<SignatureMarker/>';

function instant(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// The Assertion carries SIGNATURE_MARKER where the signature belongs, right after its Issuer.
export function buildTestResponse(options: TestResponseOptions): string {
  const now = options.issueInstant ?? new Date();
  const notBefore = options.notBefore ?? new Date(now.getTime() - 60_000);
  const notOnOrAfter = options.notOnOrAfter ?? new Date(now.getTime() + 5 * 60_000);
  const assertionId =
    options.assertionId ?? `_a${createHash('sha1').update(String(Math.random())).digest('hex')}`;
  const responseId =
    options.responseId ?? `_r${createHash('sha1').update(String(Math.random())).digest('hex')}`;
  const issuer = escapeXml(options.issuer ?? options.idpEntityId);
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<saml2p:Response xmlns:saml2p="urn:oasis:names:tc:SAML:2.0:protocol"' +
    ' xmlns:saml2="urn:oasis:names:tc:SAML:2.0:assertion"' +
    ` Destination="${escapeXml(options.acsUrl)}" ID="${responseId}"` +
    ` InResponseTo="${escapeXml(options.inResponseTo)}" IssueInstant="${instant(now)}" Version="2.0">\n` +
    `  <saml2:Issuer>${issuer}</saml2:Issuer>\n` +
    '  <saml2p:Status><saml2p:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></saml2p:Status>\n' +
    `  <saml2:Assertion ID="${assertionId}" IssueInstant="${instant(now)}" Version="2.0"` +
    ' xmlns:xs="http://www.w3.org/2001/XMLSchema">\n' +
    `    <saml2:Issuer>${issuer}</saml2:Issuer>${SIGNATURE_MARKER}\n` +
    '    <saml2:Subject>\n' +
    '      <saml2:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">' +
    `${escapeXml(options.nameId ?? options.email)}</saml2:NameID>\n` +
    '      <saml2:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">\n' +
    `        <saml2:SubjectConfirmationData InResponseTo="${escapeXml(options.inResponseTo)}"` +
    ` NotOnOrAfter="${instant(notOnOrAfter)}" Recipient="${escapeXml(options.recipient ?? options.acsUrl)}"/>\n` +
    '      </saml2:SubjectConfirmation>\n' +
    '    </saml2:Subject>\n' +
    `    <saml2:Conditions NotBefore="${instant(notBefore)}" NotOnOrAfter="${instant(notOnOrAfter)}">\n` +
    '      <saml2:AudienceRestriction>' +
    `<saml2:Audience>${escapeXml(options.audience ?? options.spEntityId)}</saml2:Audience>` +
    '</saml2:AudienceRestriction>\n' +
    '    </saml2:Conditions>\n' +
    `    <saml2:AuthnStatement AuthnInstant="${instant(now)}"><saml2:AuthnContext>` +
    '<saml2:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport' +
    '</saml2:AuthnContextClassRef></saml2:AuthnContext></saml2:AuthnStatement>\n' +
    '    <saml2:AttributeStatement>\n' +
    '      <saml2:Attribute Name="email"><saml2:AttributeValue' +
    ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:type="xs:string">' +
    `${escapeXml(options.email)}</saml2:AttributeValue></saml2:Attribute>\n` +
    '      <saml2:Attribute Name="displayName"><saml2:AttributeValue>' +
    `${escapeXml(options.fullName ?? 'Test User')}</saml2:AttributeValue></saml2:Attribute>\n` +
    '    </saml2:AttributeStatement>\n' +
    '  </saml2:Assertion>\n' +
    '</saml2p:Response>\n'
  );
}

function signatureTemplate(referenceId: string, digest: string, signatureValue: string): string {
  return (
    '<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:SignedInfo>' +
    `<ds:CanonicalizationMethod Algorithm="${ALGORITHMS.excC14n}"/>` +
    `<ds:SignatureMethod Algorithm="${ALGORITHMS.rsaSha256}"/>` +
    `<ds:Reference URI="#${referenceId}"><ds:Transforms>` +
    `<ds:Transform Algorithm="${ALGORITHMS.enveloped}"/>` +
    `<ds:Transform Algorithm="${ALGORITHMS.excC14n}"><ec:InclusiveNamespaces` +
    ` xmlns:ec="${ALGORITHMS.excC14n}" PrefixList="xs"/></ds:Transform>` +
    `</ds:Transforms><ds:DigestMethod Algorithm="${ALGORITHMS.sha256}"/>` +
    `<ds:DigestValue>${digest}</ds:DigestValue></ds:Reference></ds:SignedInfo>` +
    `<ds:SignatureValue>${signatureValue}</ds:SignatureValue></ds:Signature>`
  );
}

function findById(root: XmlElement, id: string): XmlElement {
  const match = descendants(root).find((e) => attribute(e, 'ID') === id);
  if (!match) {
    throw new Error(`No element with ID ${id}`);
  }
  return match;
}

function signatureOf(element: XmlElement): XmlElement {
  const signature = element.children.find(
    (c): c is XmlElement => c.type === 'element' && c.namespaceUri === NS.dsig,
  );
  if (!signature) {
    throw new Error('Signature template missing');
  }
  return signature;
}

// Replaces the marker with an enveloped signature over the element with the given ID.
export function signAtMarker(xml: string, id: string, key: KeyObject, marker = SIGNATURE_MARKER) {
  const withTemplate = xml.replace(marker, signatureTemplate(id, 'DIGEST', 'SIGNATURE'));
  const element = findById(parseXml(withTemplate), id);
  const canonical = canonicalize(element, {
    exclude: signatureOf(element),
    inclusivePrefixes: ['xs'],
  });
  const digest = createHash('sha256').update(canonical, 'utf8').digest('base64');
  const withDigest = withTemplate.replace('<ds:DigestValue>DIGEST<', `<ds:DigestValue>${digest}<`);
  const signedInfo = signatureOf(findById(parseXml(withDigest), id)).children.find(
    (c): c is XmlElement => c.type === 'element' && c.localName === 'SignedInfo',
  ) as XmlElement;
  const value = sign('RSA-SHA256', Buffer.from(canonicalize(signedInfo), 'utf8'), key).toString(
    'base64',
  );
  return withDigest.replace('<ds:SignatureValue>SIGNATURE<', `<ds:SignatureValue>${value}<`);
}

export function assertionIdOf(xml: string): string {
  return /<saml2:Assertion ID="([^"]+)"/.exec(xml)?.[1] ?? '';
}

export function buildSignedTestResponse(options: TestResponseOptions, key: KeyObject): string {
  const xml = buildTestResponse(options);
  return signAtMarker(xml, assertionIdOf(xml), key);
}

export interface TestLogoutResponseOptions {
  idpEntityId: string;
  sloUrl: string;
  inResponseTo: string;
  status?: string;
  responseId?: string;
}

// A LogoutResponse signed over its root, as IdPs send it with the HTTP-POST binding.
export function buildSignedTestLogoutResponse(
  options: TestLogoutResponseOptions,
  key: KeyObject,
): string {
  const id =
    options.responseId ?? `_l${createHash('sha1').update(String(Math.random())).digest('hex')}`;
  const status = options.status ?? 'urn:oasis:names:tc:SAML:2.0:status:Success';
  const xml =
    '<saml2p:LogoutResponse xmlns:saml2p="urn:oasis:names:tc:SAML:2.0:protocol"' +
    ' xmlns:saml2="urn:oasis:names:tc:SAML:2.0:assertion"' +
    ` Destination="${escapeXml(options.sloUrl)}" ID="${id}"` +
    ` InResponseTo="${escapeXml(options.inResponseTo)}" IssueInstant="${instant(new Date())}"` +
    ' Version="2.0">' +
    `<saml2:Issuer>${escapeXml(options.idpEntityId)}</saml2:Issuer>${SIGNATURE_MARKER}` +
    `<saml2p:Status><saml2p:StatusCode Value="${escapeXml(status)}"/></saml2p:Status>` +
    '</saml2p:LogoutResponse>';
  return signAtMarker(xml, id, key);
}
