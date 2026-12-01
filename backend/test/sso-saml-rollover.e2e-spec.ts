import { generateKeyPairSync } from 'node:crypto';
import { DnsTxtResolver } from '../src/modules/sso/connections/dns-txt-resolver';
import { decodeRedirectMessage } from '../src/modules/sso/saml/saml-request';
import {
  buildSignedTestLogoutResponse,
  buildSignedTestResponse,
} from '../src/modules/sso/saml/testing/saml-test-signer';
import { buildTestCertificate } from '../src/modules/sso/saml/testing/test-certificate';
import { bearer, exchangeSso, readSsoRedirect, startSso } from './utils/security-helpers';
import { TestApp, TestTenant } from './utils/test-app';

const DAY = 86_400_000;

describe('SAML certificate rollover and single logout (e2e)', () => {
  const t = new TestApp();
  const txt: Record<string, string[][]> = {};
  const oldKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const newKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const cert = (key: typeof oldKey, toDays: number) =>
    buildTestCertificate(key, {
      notBefore: new Date(Date.now() - 30 * DAY),
      notAfter: new Date(Date.now() + toDays * DAY),
    });
  const oldCert = cert(oldKey, 12);
  const newCert = cert(newKey, 400);
  let initech: TestTenant;
  let samlId = '';
  const base = () => `http://localhost:3999/api/v1/auth/sso/saml/${samlId}`;
  const IDP = 'https://idp.initech.test/entity';

  const login = async (key: typeof oldKey) => {
    const started = await startSso(t, 'peter@initech.test');
    const url = new URL(started.redirectUrl);
    const request = decodeRedirectMessage(
      encodeURIComponent(url.searchParams.get('SAMLRequest') ?? ''),
    );
    const xml = buildSignedTestResponse(
      {
        idpEntityId: IDP,
        spEntityId: `${base()}/metadata`,
        acsUrl: `${base()}/acs`,
        inResponseTo: /ID="([^"]+)"/.exec(request)?.[1] ?? '',
        email: 'peter@initech.test',
      },
      key.privateKey,
    );
    const res = await t
      .http()
      .post(`/api/v1/auth/sso/saml/${samlId}/acs`)
      .type('form')
      .send({ SAMLResponse: Buffer.from(xml).toString('base64'), RelayState: started.state })
      .expect(302);
    return readSsoRedirect(res.headers.location, started.state);
  };
  const tokensOf = async (key: typeof oldKey) => {
    const attempt = await login(key);
    expect(attempt.error).toBeUndefined();
    return (await exchangeSso(t, attempt).expect(200)).body.tokens as {
      accessToken: string;
      refreshToken: string;
    };
  };
  const postSlo = async (xml: string) =>
    new URL(
      (
        await t
          .http()
          .post(`/api/v1/auth/sso/saml/${samlId}/slo`)
          .type('form')
          .send({ SAMLResponse: Buffer.from(xml).toString('base64') })
          .expect(302)
      ).headers.location,
    );

  beforeAll(async () => {
    await t.init((builder) =>
      builder
        .overrideProvider(DnsTxtResolver)
        .useValue({ resolveTxt: (domain: string) => Promise.resolve(txt[domain] ?? []) }),
    );
    await t.resetDatabase();
    initech = await t.createTenant({ email: 'owner@initech.test', organizationName: 'Initech' });
    const saml = { idpEntityId: IDP, idpSsoUrl: 'https://idp.initech.test/sso' };
    const expired = await t
      .http()
      .post('/api/v1/sso/connections')
      .set(initech.headers)
      .send({
        protocol: 'SAML',
        name: 'Expired',
        domains: ['initech.test'],
        saml: { ...saml, idpCertificates: [cert(oldKey, -1)] },
      })
      .expect(422);
    expect(expired.body.error.code).toBe('SSO_CONFIG_INVALID');
    const created = await t
      .http()
      .post('/api/v1/sso/connections')
      .set(initech.headers)
      .send({
        protocol: 'SAML',
        name: 'Initech SAML',
        domains: ['initech.test'],
        saml: {
          ...saml,
          idpCertificates: [oldCert, newCert],
          idpSloUrl: 'https://idp.initech.test/slo',
        },
      })
      .expect(201);
    samlId = created.body.id;
    txt['initech.test'] = [[created.body.domains[0].verificationRecord]];
    await t
      .http()
      .post(`/api/v1/sso/connections/${samlId}/domains/initech.test/verify`)
      .set(initech.headers)
      .expect(200);
  });

  afterAll(async () => {
    await t.close();
  });

  it('shows both certificates, warns about the expiring one and publishes the SLO endpoint', async () => {
    const view = await t
      .http()
      .get(`/api/v1/sso/connections/${samlId}`)
      .set(initech.headers)
      .expect(200);
    expect(view.body.saml.certificates).toHaveLength(2);
    expect(view.body.saml.sloUrl).toBe(`${base()}/slo`);
    expect(view.body.warnings).toEqual([expect.stringMatching(/expires on/)]);
    const metadata = await t.http().get(`/api/v1/auth/sso/saml/${samlId}/metadata`).expect(200);
    expect(metadata.text).toContain(`<md:SingleLogoutService`);
    expect(metadata.text).toContain(`Location="${base()}/slo"`);
  });

  it('accepts either certificate during rollover and only the new one afterwards', async () => {
    expect((await login(oldKey)).code).toBeDefined();
    expect((await login(newKey)).code).toBeDefined();
    const updated = await t
      .http()
      .patch(`/api/v1/sso/connections/${samlId}`)
      .set(initech.headers)
      .send({ saml: { idpCertificates: [newCert] } })
      .expect(200);
    expect(updated.body.warnings).toEqual([]);
    expect((await login(oldKey)).error).toBe('SSO_SAML_INVALID');
    expect((await login(newKey)).code).toBeDefined();
  });

  it('revokes the session and completes SP initiated single logout', async () => {
    const tokens = await tokensOf(newKey);
    await t.http().post(`/api/v1/auth/sso/saml/${samlId}/logout`).expect(401);
    const started = await t
      .http()
      .post(`/api/v1/auth/sso/saml/${samlId}/logout`)
      .set(bearer(tokens.accessToken))
      .expect(200);
    expect(started.body.revoked).toBe(true);
    const redirect = new URL(started.body.redirectUrl);
    expect(redirect.origin + redirect.pathname).toBe('https://idp.initech.test/slo');
    const request = decodeRedirectMessage(
      encodeURIComponent(redirect.searchParams.get('SAMLRequest') ?? ''),
    );
    expect(request).toContain('<saml:NameID>peter@initech.test</saml:NameID>');
    const requestId = /ID="([^"]+)"/.exec(request)?.[1] ?? '';
    await t.http().get('/api/v1/auth/me').set(bearer(tokens.accessToken)).expect(401);
    await t
      .http()
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(401);

    const response = { idpEntityId: IDP, sloUrl: `${base()}/slo`, inResponseTo: requestId };
    const forged = await postSlo(buildSignedTestLogoutResponse(response, oldKey.privateKey));
    expect(forged.searchParams.get('error')).toBe('SSO_SAML_INVALID');
    const unknown = await postSlo(
      buildSignedTestLogoutResponse({ ...response, inResponseTo: '_nope' }, newKey.privateKey),
    );
    expect(unknown.searchParams.get('error')).toBe('SSO_REPLAY');
    const done = await postSlo(buildSignedTestLogoutResponse(response, newKey.privateKey));
    expect(done.pathname).toBe('/sso/logged-out');
    expect(done.searchParams.get('status')).toBe('success');
    const replay = await postSlo(buildSignedTestLogoutResponse(response, newKey.privateKey));
    expect(replay.searchParams.get('error')).toBe('SSO_REPLAY');
    const audit = await t.prisma.auditLog.findMany({ where: { action: 'auth.sso_logout' } });
    expect(audit).toHaveLength(1);
  });

  it('refuses logout through a connection the user never signed in with', async () => {
    const res = await t
      .http()
      .post(`/api/v1/auth/sso/saml/${samlId}/logout`)
      .set(bearer(initech.accessToken))
      .expect(404);
    expect(res.body.error.code).toBe('SSO_NOT_CONFIGURED');
    await t.http().get('/api/v1/auth/me').set(bearer(initech.accessToken)).expect(200);
  });
});
