import { parseXml } from './xml-parser';
import { attribute, childElements, NS, textContent } from './xml-query';
import {
  buildAuthnRequest,
  buildSpMetadata,
  decodeRedirectMessage,
  encodeRedirectMessage,
  newSamlId,
} from './saml-request';

const input = {
  spEntityId: 'https://api.example.com/api/v1/auth/sso/saml/c1/metadata',
  acsUrl: 'https://api.example.com/api/v1/auth/sso/saml/c1/acs',
  idpSsoUrl: 'https://idp.example.com/sso?tenant=a&b=1',
  relayState: 'relay/with+chars',
};

describe('SAML AuthnRequest', () => {
  it('produces an HTTP-Redirect URL with a deflated, base64 and URL encoded request', () => {
    const result = buildAuthnRequest({
      ...input,
      issueInstant: new Date('2026-11-17T10:00:00.123Z'),
    });
    const url = new URL(result.redirectUrl);
    expect(url.origin + url.pathname).toBe('https://idp.example.com/sso');
    expect(url.searchParams.get('tenant')).toBe('a');
    expect(url.searchParams.get('RelayState')).toBe('relay/with+chars');
    const encoded = /SAMLRequest=([^&]+)/.exec(result.redirectUrl)?.[1] as string;
    const xml = decodeRedirectMessage(encoded);
    expect(xml).toBe(result.xml);
    const root = parseXml(xml);
    expect(root.localName).toBe('AuthnRequest');
    expect(attribute(root, 'ID')).toBe(result.requestId);
    expect(attribute(root, 'IssueInstant')).toBe('2026-11-17T10:00:00Z');
    expect(attribute(root, 'Destination')).toBe(input.idpSsoUrl);
    expect(attribute(root, 'AssertionConsumerServiceURL')).toBe(input.acsUrl);
    expect(textContent(childElements(root, NS.assertion, 'Issuer')[0])).toBe(input.spEntityId);
  });

  it('round trips arbitrary payloads through the redirect encoding', () => {
    const xml = '<a>' + 'x'.repeat(5000) + '</a>';
    const encoded = encodeRedirectMessage(xml);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(decodeRedirectMessage(encoded)).toBe(xml);
  });

  it('creates IDs that are valid xs:ID values and unique', () => {
    const a = newSamlId();
    expect(a).toMatch(/^_[0-9a-f]{40}$/);
    expect(newSamlId()).not.toBe(a);
  });

  it('builds SP metadata that requires signed assertions', () => {
    const root = parseXml(buildSpMetadata(input));
    expect(attribute(root, 'entityID')).toBe(input.spEntityId);
    const sp = childElements(root, NS.metadata, 'SPSSODescriptor')[0];
    expect(attribute(sp, 'WantAssertionsSigned')).toBe('true');
    const acs = childElements(sp, NS.metadata, 'AssertionConsumerService')[0];
    expect(attribute(acs, 'Location')).toBe(input.acsUrl);
  });
});
