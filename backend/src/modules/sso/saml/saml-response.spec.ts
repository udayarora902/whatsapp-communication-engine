import { generateKeyPairSync, X509Certificate } from 'node:crypto';
import {
  FROZEN_CONTEXT,
  FROZEN_IDP_CERT_PEM,
  FROZEN_RESPONSE_XML,
} from './fixtures/frozen-response.fixture';
import { SamlValidationError } from './saml-errors';
import { SamlValidationContext, validateSamlResponse } from './saml-response';
import {
  assertionIdOf,
  buildSignedTestResponse,
  buildTestResponse,
  signAtMarker,
  TestResponseOptions,
} from './testing/saml-test-signer';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const NOW = Date.parse('2026-11-17T12:00:00Z');
const ENDPOINTS = {
  idpEntityId: 'https://idp.example.com/entity',
  spEntityId: 'https://api.example.com/api/v1/auth/sso/saml/c1/metadata',
  acsUrl: 'https://api.example.com/api/v1/auth/sso/saml/c1/acs',
};
const ctx: SamlValidationContext = {
  ...ENDPOINTS,
  key: publicKey,
  wantAssertionsSigned: true,
  nowMs: NOW,
};
const base: TestResponseOptions = {
  ...ENDPOINTS,
  inResponseTo: '_req1',
  email: 'Jane@Example.com',
  issueInstant: new Date(NOW),
};

function failure(xml: string, context: SamlValidationContext = ctx): string {
  try {
    validateSamlResponse(xml, context);
  } catch (error) {
    if (error instanceof SamlValidationError) {
      return error.reason;
    }
    throw error;
  }
  return 'ACCEPTED';
}

describe('validateSamlResponse with the frozen fixture', () => {
  const frozen: SamlValidationContext = {
    ...FROZEN_CONTEXT,
    key: new X509Certificate(FROZEN_IDP_CERT_PEM).publicKey,
    wantAssertionsSigned: true,
  };

  it('accepts the independently signed response', () => {
    const result = validateSamlResponse(FROZEN_RESPONSE_XML, frozen);
    expect(result).toEqual(
      expect.objectContaining({
        assertionId: '_frozenassertion0001',
        inResponseTo: FROZEN_CONTEXT.requestId,
        email: 'jane.doe@frozen.example',
        fullName: 'Jane & Co <Doe>',
      }),
    );
  });

  it('detects a one character change in the signed assertion', () => {
    const tampered = FROZEN_RESPONSE_XML.replace(
      'jane.doe@frozen.example</NameID>',
      'jane.doe@frozen.exampla</NameID>',
    );
    expect(failure(tampered, frozen)).toBe('SIGNATURE_INVALID');
  });

  it('rejects the fixture under another key', () => {
    expect(failure(FROZEN_RESPONSE_XML, { ...frozen, key: publicKey })).toBe('SIGNATURE_INVALID');
  });

  it('rejects the fixture once it has expired', () => {
    expect(
      failure(FROZEN_RESPONSE_XML, { ...frozen, nowMs: FROZEN_CONTEXT.nowMs + 10 * 60_000 }),
    ).toBe('EXPIRED');
  });
});

describe('validateSamlResponse with generated signatures', () => {
  it('accepts a correctly signed response and normalizes the email', () => {
    const result = validateSamlResponse(buildSignedTestResponse(base, privateKey), ctx);
    expect(result.email).toBe('jane@example.com');
    expect(result.inResponseTo).toBe('_req1');
    expect(result.fullName).toBe('Test User');
  });

  it('rejects tampering after signing', () => {
    const xml = buildSignedTestResponse(base, privateKey).replace(
      '>Jane@Example.com</saml2:AttributeValue>',
      '>eve@example.com</saml2:AttributeValue>',
    );
    expect(failure(xml)).toBe('SIGNATURE_INVALID');
  });

  it('rejects a signature from another key', () => {
    expect(failure(buildSignedTestResponse(base, other.privateKey))).toBe('SIGNATURE_INVALID');
  });

  it('rejects unsigned assertions', () => {
    expect(failure(buildTestResponse(base).replace('<SignatureMarker/>', ''))).toBe('UNSIGNED');
  });

  it('rejects expired, not yet valid and future assertions with 120 seconds of skew', () => {
    const expired = buildSignedTestResponse(
      { ...base, issueInstant: new Date(NOW - 10 * 60_000), notOnOrAfter: new Date(NOW - 121_000) },
      privateKey,
    );
    expect(failure(expired)).toBe('EXPIRED');
    const withinSkew = buildSignedTestResponse(
      { ...base, issueInstant: new Date(NOW - 10 * 60_000), notOnOrAfter: new Date(NOW - 100_000) },
      privateKey,
    );
    expect(failure(withinSkew)).toBe('ACCEPTED');
    const early = buildSignedTestResponse(
      { ...base, notBefore: new Date(NOW + 200_000) },
      privateKey,
    );
    expect(failure(early)).toBe('NOT_YET_VALID');
  });

  it('rejects a wrong audience, recipient, issuer and destination', () => {
    expect(
      failure(buildSignedTestResponse({ ...base, audience: 'https://evil' }, privateKey)),
    ).toBe('AUDIENCE_MISMATCH');
    expect(
      failure(buildSignedTestResponse({ ...base, recipient: 'https://evil/acs' }, privateKey)),
    ).toBe('RECIPIENT_MISMATCH');
    expect(failure(buildSignedTestResponse({ ...base, issuer: 'https://evil' }, privateKey))).toBe(
      'ISSUER_MISMATCH',
    );
    expect(
      failure(buildSignedTestResponse(base, privateKey), { ...ctx, acsUrl: 'https://other/acs' }),
    ).toBe('DESTINATION_MISMATCH');
  });

  it('rejects unsupported digest algorithms', () => {
    const xml = buildSignedTestResponse(base, privateKey).replace(
      'http://www.w3.org/2001/04/xmlenc#sha256',
      'http://www.w3.org/2000/09/xmldsig#sha1',
    );
    expect(failure(xml)).toBe('SIGNATURE_INVALID');
  });

  it('rejects comments that would truncate the NameID', () => {
    const xml = buildSignedTestResponse(base, privateKey).replace(
      'Jane@Example.com</saml2:NameID>',
      'Jane@Example.com<!---->.evil.com</saml2:NameID>',
    );
    expect(failure(xml)).toBe('MALFORMED');
  });

  it('rejects a DOCTYPE', () => {
    const xml = buildSignedTestResponse(base, privateKey).replace(
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE r [<!ENTITY e "x">]>',
    );
    expect(failure(xml)).toBe('MALFORMED');
  });
});

describe('signature wrapping defenses', () => {
  const signed = buildSignedTestResponse(base, privateKey);
  const signedAssertion = /<saml2:Assertion[\s\S]*<\/saml2:Assertion>/.exec(signed)?.[0] as string;
  const evilAssertion = buildTestResponse({
    ...base,
    email: 'eve@example.com',
    assertionId: '_evil',
  })
    .match(/<saml2:Assertion[\s\S]*<\/saml2:Assertion>/)?.[0]
    .replace('<SignatureMarker/>', '') as string;

  it('rejects a second, unsigned assertion next to the signed one', () => {
    expect(
      failure(signed.replace('</saml2p:Response>', `${evilAssertion}</saml2p:Response>`)),
    ).toBe('MALFORMED');
  });

  it('rejects the signed assertion hidden inside the evil one', () => {
    const wrapped = evilAssertion.replace(
      '</saml2:Assertion>',
      `${signedAssertion}</saml2:Assertion>`,
    );
    expect(failure(signed.replace(signedAssertion, wrapped))).toBe('MALFORMED');
  });

  it('rejects an evil assertion that reuses the signed ID', () => {
    const id = assertionIdOf(signed);
    const sameId = evilAssertion.replace('ID="_evil"', `ID="${id}"`);
    const extensions = `<saml2p:Extensions>${signedAssertion}</saml2p:Extensions>`;
    expect(failure(signed.replace(signedAssertion, `${extensions}${sameId}`))).toBe('MALFORMED');
  });

  it('ignores a valid signature over another element and a retargeted reference', () => {
    const xml = buildTestResponse(base).replace('<SignatureMarker/>', '');
    const subjectSigned = signAtMarker(
      xml.replace('<saml2:Subject>', '<saml2:Subject ID="_subject"><SubjectSig/>'),
      '_subject',
      privateKey,
      '<SubjectSig/>',
    );
    expect(failure(subjectSigned)).toBe('UNSIGNED');
    const signed = buildSignedTestResponse(base, privateKey);
    const retargeted = signed.replace(`URI="#${assertionIdOf(signed)}"`, 'URI="#_other"');
    expect(failure(retargeted)).toBe('SIGNATURE_INVALID');
  });

  it('rejects an unsigned evil assertion when only a moved signature remains', () => {
    const signatureXml = /<ds:Signature[\s\S]*<\/ds:Signature>/.exec(signed)?.[0] as string;
    const evilWithSignature = evilAssertion.replace(
      '</saml2:Issuer>',
      `</saml2:Issuer>${signatureXml}`,
    );
    expect(failure(signed.replace(signedAssertion, evilWithSignature))).toBe('SIGNATURE_INVALID');
  });
});
