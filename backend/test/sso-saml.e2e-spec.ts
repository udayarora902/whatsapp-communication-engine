import { generateKeyPairSync } from 'node:crypto';
import { DnsTxtResolver } from '../src/modules/sso/connections/dns-txt-resolver';
import { decodeRedirectMessage } from '../src/modules/sso/saml/saml-request';
import {
  buildSignedTestResponse,
  buildTestResponse,
} from '../src/modules/sso/saml/testing/saml-test-signer';
import { TestApp, TestTenant } from './utils/test-app';
import { bearer, exchangeSso, readSsoRedirect, startSso } from './utils/security-helpers';

describe('Enterprise SSO with SAML 2.0 (e2e)', () => {
  const t = new TestApp();
  const txt: Record<string, string[][]> = {};
  const idp = generateKeyPairSync('rsa', { modulusLength: 2048 });
  let globex: TestTenant;
  let samlId = '';
  const acsPath = () => `/api/v1/auth/sso/saml/${samlId}/acs`;
  const endpoints = () => ({
    idpEntityId: 'https://idp.globex.test/entity',
    spEntityId: `http://localhost:3999/api/v1/auth/sso/saml/${samlId}/metadata`,
    acsUrl: `http://localhost:3999/api/v1/auth/sso/saml/${samlId}/acs`,
  });
  const startSaml = async () => {
    const started = await startSso(t, 'max@globex.test');
    const url = new URL(started.redirectUrl);
    const request = decodeRedirectMessage(
      encodeURIComponent(url.searchParams.get('SAMLRequest') ?? ''),
    );
    return {
      ...started,
      requestId: /ID="([^"]+)"/.exec(request)?.[1] ?? '',
      relayState: url.searchParams.get('RelayState') ?? '',
    };
  };
  const postAcs = async (xml: string, relayState: string) => {
    const res = await t
      .http()
      .post(acsPath())
      .type('form')
      .send({ SAMLResponse: Buffer.from(xml).toString('base64'), RelayState: relayState })
      .expect(302);
    return readSsoRedirect(res.headers.location, relayState);
  };

  beforeAll(async () => {
    await t.init((builder) =>
      builder
        .overrideProvider(DnsTxtResolver)
        .useValue({ resolveTxt: (domain: string) => Promise.resolve(txt[domain] ?? []) }),
    );
    await t.resetDatabase();
    globex = await t.createTenant({ email: 'owner@globex.test', organizationName: 'Globex' });
    const created = await t
      .http()
      .post('/api/v1/sso/connections')
      .set(globex.headers)
      .send({
        protocol: 'SAML',
        name: 'Globex SAML',
        domains: ['globex.test'],
        saml: {
          idpEntityId: 'https://idp.globex.test/entity',
          idpSsoUrl: 'https://idp.globex.test/sso',
          idpCertificate: idp.publicKey.export({ type: 'spki', format: 'pem' }),
        },
      })
      .expect(201);
    samlId = created.body.id;
    txt['globex.test'] = [[created.body.domains[0].verificationRecord]];
    await t
      .http()
      .post(`/api/v1/sso/connections/${samlId}/domains/globex.test/verify`)
      .set(globex.headers)
      .expect(200);
  });

  afterAll(async () => {
    await t.close();
  });

  it('serves SP metadata', async () => {
    const res = await t.http().get(`/api/v1/auth/sso/saml/${samlId}/metadata`).expect(200);
    expect(res.headers['content-type']).toContain('application/samlmetadata+xml');
    expect(res.text).toContain(`entityID="${endpoints().spEntityId}"`);
    expect(res.text).toContain(`Location="${endpoints().acsUrl}"`);
  });

  it('accepts a signed assertion once and rejects its replay', async () => {
    const started = await startSaml();
    expect(started.relayState).toBe(started.state);
    const xml = buildSignedTestResponse(
      { ...endpoints(), inResponseTo: started.requestId, email: 'max@globex.test' },
      idp.privateKey,
    );
    const attempt = await postAcs(xml, started.state);
    const login = await exchangeSso(t, attempt).expect(200);
    const me = await t
      .http()
      .get('/api/v1/auth/me')
      .set(bearer(login.body.tokens.accessToken))
      .expect(200);
    expect(me.body.organizations).toEqual([
      expect.objectContaining({ id: globex.organizationId, role: 'read_only' }),
    ]);
    expect((await postAcs(xml, started.state)).error).toBe('SSO_REPLAY');
  });

  it('rejects wrapping, tampering, expired and wrong audience responses', async () => {
    const signedFor = async (overrides: Record<string, unknown>) => {
      const started = await startSaml();
      const options = {
        ...endpoints(),
        inResponseTo: started.requestId,
        email: 'max@globex.test',
        ...overrides,
      };
      return { started, xml: buildSignedTestResponse(options, idp.privateKey) };
    };
    const wrap = await signedFor({});
    const evil = buildTestResponse({
      ...endpoints(),
      inResponseTo: wrap.started.requestId,
      email: 'evil@globex.test',
      assertionId: '_evil',
    })
      .match(/<saml2:Assertion[\s\S]*<\/saml2:Assertion>/)?.[0]
      .replace('<SignatureMarker/>', '');
    const wrapped = await postAcs(
      wrap.xml.replace('</saml2p:Response>', `${evil}</saml2p:Response>`),
      wrap.started.state,
    );
    expect(wrapped.error).toBe('SSO_SAML_INVALID');
    const tamper = await signedFor({});
    expect(
      (
        await postAcs(
          tamper.xml.replace(
            '>max@globex.test</saml2:NameID>',
            '>owner@globex.test</saml2:NameID>',
          ),
          tamper.started.state,
        )
      ).error,
    ).toBe('SSO_SAML_INVALID');
    const expired = await signedFor({ issueInstant: new Date(Date.now() - 3600_000) });
    expect((await postAcs(expired.xml, expired.started.state)).error).toBe('SSO_SAML_INVALID');
    const audience = await signedFor({ audience: 'https://evil.test/sp' });
    expect((await postAcs(audience.xml, audience.started.state)).error).toBe('SSO_SAML_INVALID');
    const forged = await signedFor({});
    expect((await postAcs(forged.xml, 'wrong-relay-state-value')).error).toBe('SSO_STATE_INVALID');
    const reasons = await t.prisma.auditLog.findMany({
      where: { action: 'auth.sso_failed', resourceId: samlId },
    });
    expect(reasons.length).toBeGreaterThanOrEqual(5);
  });
});
