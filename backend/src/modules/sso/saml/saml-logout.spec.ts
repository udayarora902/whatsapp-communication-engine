import { generateKeyPairSync } from 'node:crypto';
import { SamlValidationError } from './saml-errors';
import { buildLogoutRequest, validateLogoutResponse } from './saml-logout';
import { buildSpMetadata, decodeRedirectMessage } from './saml-request';
import { buildSignedTestLogoutResponse } from './testing/saml-test-signer';

const idp = generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const SLO = 'https://api.example.com/api/v1/auth/sso/saml/c1/slo';
const IDP = 'https://idp.example.com/entity';
const ctx = { idpEntityId: IDP, sloUrl: SLO, key: [other.publicKey, idp.publicKey] };

const reason = (xml: string, context = ctx) => {
  try {
    validateLogoutResponse(xml, context);
    return 'ACCEPTED';
  } catch (error) {
    return error instanceof SamlValidationError ? error.reason : String(error);
  }
};

describe('SAML single logout', () => {
  it('builds a deflated LogoutRequest for the redirect binding', () => {
    const request = buildLogoutRequest({
      spEntityId: 'https://api.example.com/sp',
      idpSloUrl: 'https://idp.example.com/slo?tenant=1',
      nameId: 'jane@example.com',
    });
    const url = new URL(request.redirectUrl);
    expect(url.searchParams.get('tenant')).toBe('1');
    const xml = decodeRedirectMessage(encodeURIComponent(url.searchParams.get('SAMLRequest')!));
    expect(xml).toBe(request.xml);
    expect(xml).toContain(`ID="${request.requestId}"`);
    expect(xml).toContain('Destination="https://idp.example.com/slo?tenant=1"');
    expect(xml).toContain('<saml:NameID>jane@example.com</saml:NameID>');
  });

  it('accepts a LogoutResponse signed by any trusted key and reports its status', () => {
    const xml = buildSignedTestLogoutResponse(
      { idpEntityId: IDP, sloUrl: SLO, inResponseTo: '_req' },
      idp.privateKey,
    );
    expect(validateLogoutResponse(xml, ctx)).toEqual({
      inResponseTo: '_req',
      success: true,
      statusCode: 'urn:oasis:names:tc:SAML:2.0:status:Success',
    });
    const partial = buildSignedTestLogoutResponse(
      {
        idpEntityId: IDP,
        sloUrl: SLO,
        inResponseTo: '_req',
        status: 'urn:oasis:names:tc:SAML:2.0:status:Responder',
      },
      idp.privateKey,
    );
    expect(validateLogoutResponse(partial, ctx).success).toBe(false);
  });

  it('rejects unsigned, tampered, foreign and misaddressed responses', () => {
    const good = { idpEntityId: IDP, sloUrl: SLO, inResponseTo: '_req' };
    const signed = buildSignedTestLogoutResponse(good, idp.privateKey);
    expect(reason(signed.replace(/<ds:Signature[\s\S]*<\/ds:Signature>/, ''))).toBe('UNSIGNED');
    expect(reason(signed.replace('InResponseTo="_req"', 'InResponseTo="_other"'))).toBe(
      'SIGNATURE_INVALID',
    );
    expect(reason(signed, { ...ctx, key: [other.publicKey] })).toBe('SIGNATURE_INVALID');
    expect(
      reason(
        buildSignedTestLogoutResponse({ ...good, idpEntityId: 'https://evil' }, idp.privateKey),
      ),
    ).toBe('ISSUER_MISMATCH');
    expect(
      reason(
        buildSignedTestLogoutResponse({ ...good, sloUrl: 'https://evil/slo' }, idp.privateKey),
      ),
    ).toBe('DESTINATION_MISMATCH');
    expect(reason('<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol"/>')).toBe(
      'MALFORMED',
    );
  });

  it('lists SingleLogoutService in SP metadata only when configured', () => {
    const endpoints = { spEntityId: 'https://sp', acsUrl: 'https://sp/acs' };
    expect(buildSpMetadata(endpoints)).not.toContain('SingleLogoutService');
    const metadata = buildSpMetadata({ ...endpoints, sloUrl: SLO });
    expect(metadata).toContain(`<md:SingleLogoutService`);
    expect(metadata).toContain(`Location="${SLO}"`);
    expect(metadata.indexOf('SingleLogoutService')).toBeLessThan(metadata.indexOf('NameIDFormat'));
  });
});
