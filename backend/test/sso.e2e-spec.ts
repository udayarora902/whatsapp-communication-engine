import { DnsTxtResolver } from '../src/modules/sso/connections/dns-txt-resolver';
import { OidcProviderStub } from '../src/modules/sso/oidc/testing/oidc-provider-stub';
import { TestApp, TestTenant } from './utils/test-app';
import {
  bearer,
  exchangeSso,
  PASSWORD,
  readSsoRedirect,
  register,
  startSso,
} from './utils/security-helpers';

describe('Enterprise SSO (e2e)', () => {
  const t = new TestApp();
  const stub = new OidcProviderStub();
  const txt: Record<string, string[][]> = {};
  let acme: TestTenant;
  let connectionId = '';

  const oidcLogin = async (
    email: string,
    claims: Record<string, unknown> = {},
    alg: 'RS256' | 'ES256' = 'RS256',
  ) => {
    const started = await startSso(t, email);
    const { code, state } = stub.authorize(
      started.redirectUrl,
      { sub: `sub-${email}`, email, email_verified: true, ...claims },
      alg,
    );
    const res = await t
      .http()
      .get('/api/v1/auth/sso/oidc/callback')
      .query({ code, state, session_state: 'x' })
      .expect(302);
    return readSsoRedirect(res.headers.location, started.state);
  };
  const patchConnection = (id: string, body: Record<string, unknown>) =>
    t.http().patch(`/api/v1/sso/connections/${id}`).set(acme.headers).send(body);

  beforeAll(async () => {
    await stub.start();
    await t.init((builder) =>
      builder
        .overrideProvider(DnsTxtResolver)
        .useValue({ resolveTxt: (domain: string) => Promise.resolve(txt[domain] ?? []) }),
    );
    await t.resetDatabase();
    acme = await t.createTenant({ email: 'owner@acme.test', organizationName: 'Acme' });
    await register(t, 'pw@acme.test');
  });

  afterAll(async () => {
    await t.close();
    await stub.stop();
  });

  it('creates an OIDC connection with an encrypted secret and verifies its domain over DNS', async () => {
    const created = await t
      .http()
      .post('/api/v1/sso/connections')
      .set(acme.headers)
      .send({
        protocol: 'OIDC',
        name: 'Acme IdP',
        domains: ['Acme.test'],
        defaultRoleKey: 'support_agent',
        oidc: {
          issuer: stub.issuer,
          clientId: stub.clientId,
          clientSecret: stub.clientSecret,
          allowPrivateTargets: true,
        },
      })
      .expect(201);
    connectionId = created.body.id;
    expect(JSON.stringify(created.body)).not.toContain(stub.clientSecret);
    expect(created.body.oidc.clientSecretSet).toBe(true);
    const row = await t.prisma.ssoConnection.findUniqueOrThrow({ where: { id: connectionId } });
    expect(row.configCiphertext).not.toContain(stub.clientSecret);
    const [domain] = created.body.domains;
    expect(domain).toEqual(expect.objectContaining({ domain: 'acme.test', verified: false }));

    const other = await t.createTenant({ email: 'x@other.test', organizationName: 'Other' });
    const taken = await t
      .http()
      .post('/api/v1/sso/connections')
      .set(other.headers)
      .send({
        protocol: 'OIDC',
        name: 'Dup',
        domains: ['acme.test'],
        oidc: { issuer: 'https://idp.other.test', clientId: 'c', clientSecret: 's' },
      })
      .expect(409);
    expect(taken.body.error.code).toBe('SSO_DOMAIN_TAKEN');
    const gmail = await patchConnection(connectionId, { domains: ['gmail.com'] }).expect(422);
    expect(gmail.body.error.code).toBe('SSO_CONFIG_INVALID');

    expect(
      (await t.http().get('/api/v1/auth/sso/discover').query({ email: 'a@acme.test' })).body
        .ssoAvailable,
    ).toBe(false);
    const verifyPath = `/api/v1/sso/connections/${connectionId}/domains/acme.test/verify`;
    const failed = await t.http().post(verifyPath).set(acme.headers).expect(422);
    expect(failed.body.error.code).toBe('SSO_DOMAIN_VERIFICATION_FAILED');
    txt['acme.test'] = [['v=spf1 -all'], [domain.verificationRecord]];
    const verified = await t.http().post(verifyPath).set(acme.headers).expect(200);
    expect(verified.body.verified).toBe(true);
    const discover = await t
      .http()
      .get('/api/v1/auth/sso/discover')
      .query({ email: 'a@acme.test' })
      .expect(200);
    expect(discover.body).toEqual({ ssoAvailable: true, enforced: false, protocol: 'OIDC' });
    const audit = await t.prisma.auditLog.findMany({
      where: { resourceId: connectionId },
      select: { action: true },
    });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'sso.connection_created',
        'sso.domain_verification_failed',
        'sso.domain_verified',
      ]),
    );
  });

  it('completes the OIDC flow with PKCE, provisions the user and exchanges a one time code', async () => {
    const started = await startSso(t, 'jane@acme.test');
    const params = new URL(started.redirectUrl).searchParams;
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('state')).toBe(started.state);
    expect(params.get('nonce')).toBeTruthy();
    const { code } = stub.authorize(started.redirectUrl, {
      sub: 'jane-1',
      email: 'jane@acme.test',
      name: 'Jane',
    });
    const res = await t
      .http()
      .get('/api/v1/auth/sso/oidc/callback')
      .query({ code, state: started.state })
      .expect(302);
    expect(res.headers.location).toMatch(/^http:\/\/localhost:3001\/sso\/complete\?code=/);
    expect(res.headers.location).not.toContain('eyJ');
    const attempt = readSsoRedirect(res.headers.location, started.state);
    const wrongState = await exchangeSso(t, { ...attempt, state: 'x'.repeat(40) }).expect(400);
    expect(wrongState.body.error.code).toBe('SSO_CODE_INVALID');

    const second = await oidcLogin('jane@acme.test', { sub: 'jane-1' }, 'ES256');
    const login = await exchangeSso(t, second).expect(200);
    await exchangeSso(t, second).expect(400);
    const me = await t
      .http()
      .get('/api/v1/auth/me')
      .set(bearer(login.body.tokens.accessToken))
      .expect(200);
    expect(me.body.organizations).toEqual([
      expect.objectContaining({ id: acme.organizationId, role: 'support_agent' }),
    ]);
    expect(await t.prisma.userIdentity.count({ where: { connectionId, subject: 'jane-1' } })).toBe(
      1,
    );

    const replay = await t
      .http()
      .get('/api/v1/auth/sso/oidc/callback')
      .query({ code: 'reused', state: started.state })
      .expect(302);
    expect(readSsoRedirect(replay.headers.location, '').error).toBe('SSO_STATE_INVALID');
  });

  it('rejects unverified emails, foreign domains and users when auto provisioning is off', async () => {
    expect((await oidcLogin('ann@acme.test', { email_verified: false })).error).toBe(
      'SSO_EMAIL_NOT_VERIFIED',
    );
    expect((await oidcLogin('ann@acme.test', { email: 'ann@evil.test' })).error).toBe(
      'SSO_DOMAIN_NOT_ALLOWED',
    );
    expect((await oidcLogin('ann@acme.test', { nonce: 'forged' })).error).toBe('SSO_TOKEN_INVALID');
    await patchConnection(connectionId, { autoProvision: false }).expect(200);
    expect((await oidcLogin('ann@acme.test')).error).toBe('SSO_USER_NOT_PROVISIONED');
    await patchConnection(connectionId, { autoProvision: true }).expect(200);
    const failures = await t.prisma.auditLog.count({ where: { action: 'auth.sso_failed' } });
    expect(failures).toBeGreaterThanOrEqual(4);
  });

  it('honours requireMfa through the IdP only while the connection trusts IdP MFA', async () => {
    const login = async () =>
      (await exchangeSso(t, await oidcLogin('jane@acme.test', { sub: 'jane-1' })).expect(200)).body
        .tokens.accessToken as string;
    const trusted = await login();
    await patchConnection(connectionId, { trustIdpMfa: false }).expect(200);
    const untrusted = await login();
    const setRequireMfa = async (settings: object) => {
      await t.prisma.organization.update({
        where: { id: acme.organizationId },
        data: { settings },
      });
      await t.redis.deleteByPattern(
        `${t.redis.keyPrefix}:cache:membership:${acme.organizationId}:*`,
      );
    };
    await setRequireMfa({ security: { requireMfa: true } });
    const current = (token: string) =>
      t
        .http()
        .get(`/api/v1/organizations/${acme.organizationId}/current`)
        .set({ ...bearer(token), 'x-organization-id': acme.organizationId });
    await current(trusted).expect(200);
    expect((await current(untrusted).expect(403)).body.error.code).toBe('MFA_REQUIRED');
    await setRequireMfa({});
    await patchConnection(connectionId, { trustIdpMfa: true }).expect(200);
  });

  it('enforces SSO for password logins and registration, with a break glass owner', async () => {
    await patchConnection(connectionId, {
      enforced: true,
      breakGlassUserIds: [acme.userId],
    }).expect(200);
    const blocked = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'pw@acme.test', password: PASSWORD })
      .expect(403);
    expect(blocked.body.error.code).toBe('SSO_REQUIRED');
    const signup = await t
      .http()
      .post('/api/v1/auth/register')
      .send({ email: 'new@acme.test', password: PASSWORD, fullName: 'New' })
      .expect(403);
    expect(signup.body.error.code).toBe('SSO_REQUIRED');
    await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'owner@acme.test', password: PASSWORD })
      .expect(200);
    const discover = await t
      .http()
      .get('/api/v1/auth/sso/discover')
      .query({ email: 'pw@acme.test' })
      .expect(200);
    expect(discover.body.enforced).toBe(true);
    expect(await t.prisma.auditLog.count({ where: { action: 'auth.sso_break_glass_login' } })).toBe(
      1,
    );
    await patchConnection(connectionId, { enforced: false }).expect(200);
    await t
      .http()
      .post('/api/v1/auth/login')
      .send({ email: 'pw@acme.test', password: PASSWORD })
      .expect(200);
  });
});
