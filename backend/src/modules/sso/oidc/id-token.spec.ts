import { generateKeyPairSync, KeyObject } from 'node:crypto';
import { IdTokenError, verifyIdToken } from './id-token';
import { JwsAlgorithm } from './jwk';
import { signTestJwt } from './testing/oidc-test-tokens';

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const NOW = 1_800_000_000_000;
const expectations = {
  issuer: 'https://idp.example.com',
  clientId: 'client-1',
  nonce: 'n-1',
  nowMs: NOW,
};

function claims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: 'https://idp.example.com',
    aud: 'client-1',
    sub: 'user-123',
    email: 'Jane@Example.com',
    email_verified: true,
    nonce: 'n-1',
    iat: NOW / 1000 - 10,
    exp: NOW / 1000 + 300,
    ...overrides,
  };
}

const keys: Record<string, KeyObject> = { rsa: rsa.publicKey, ec: ec.publicKey };
const resolver = (kid: string | undefined, _alg: JwsAlgorithm) => {
  const key = kid ? keys[kid] : undefined;
  return key ? Promise.resolve(key) : Promise.reject(new IdTokenError('unknown key'));
};

async function reason(token: string, exp = expectations): Promise<string> {
  try {
    await verifyIdToken(token, resolver, exp);
    return 'ACCEPTED';
  } catch (error) {
    return (error as Error).message;
  }
}

describe('verifyIdToken', () => {
  it('accepts RS256 and ES256 tokens and normalizes claims', async () => {
    const rs = await verifyIdToken(
      signTestJwt(claims(), rsa.privateKey, 'RS256', 'rsa'),
      resolver,
      expectations,
    );
    expect(rs).toEqual(
      expect.objectContaining({ sub: 'user-123', email: 'jane@example.com', emailVerified: true }),
    );
    const es = await verifyIdToken(
      signTestJwt(claims(), ec.privateKey, 'ES256', 'ec'),
      resolver,
      expectations,
    );
    expect(es.sub).toBe('user-123');
  });

  it('rejects tampered payloads and keys of the wrong type for the algorithm', async () => {
    const token = signTestJwt(claims(), rsa.privateKey, 'RS256', 'rsa');
    const [h, , s] = token.split('.');
    const forged = Buffer.from(JSON.stringify(claims({ sub: 'admin' }))).toString('base64url');
    expect(await reason(`${h}.${forged}.${s}`)).toMatch(/signature/);
    expect(await reason(signTestJwt(claims(), rsa.privateKey, 'RS256', 'ec'))).toMatch(/signature/);
  });

  it('rejects alg none and symmetric algorithms', async () => {
    expect(await reason(signTestJwt(claims(), rsa.privateKey, 'none', 'rsa'))).toMatch(/algorithm/);
    expect(await reason(signTestJwt(claims(), rsa.privateKey, 'HS256', 'rsa'))).toMatch(
      /algorithm/,
    );
  });

  it('checks issuer, audience, authorized party and nonce', async () => {
    const sign = (o: Record<string, unknown>) =>
      signTestJwt(claims(o), rsa.privateKey, 'RS256', 'rsa');
    expect(await reason(sign({ iss: 'https://evil' }))).toMatch(/issuer/);
    expect(await reason(sign({ aud: 'other' }))).toMatch(/audience/);
    expect(await reason(sign({ aud: ['client-1', 'other'] }))).toMatch(/authorized party/);
    expect(await reason(sign({ aud: ['client-1', 'other'], azp: 'client-1' }))).toBe('ACCEPTED');
    expect(await reason(sign({ nonce: 'n-2' }))).toMatch(/nonce/);
    expect(await reason(sign({ nonce: undefined }))).toMatch(/nonce/);
  });

  it('applies 60 seconds of skew to exp and iat', async () => {
    const sign = (o: Record<string, unknown>) =>
      signTestJwt(claims(o), rsa.privateKey, 'RS256', 'rsa');
    expect(await reason(sign({ exp: NOW / 1000 - 30 }))).toBe('ACCEPTED');
    expect(await reason(sign({ exp: NOW / 1000 - 61 }))).toMatch(/expired/);
    expect(await reason(sign({ iat: NOW / 1000 + 30 }))).toBe('ACCEPTED');
    expect(await reason(sign({ iat: NOW / 1000 + 120 }))).toMatch(/future/);
    expect(await reason(sign({ exp: undefined }))).toMatch(/exp/);
  });

  it('reports email_verified false so the caller can refuse it', async () => {
    const result = await verifyIdToken(
      signTestJwt(claims({ email_verified: false }), rsa.privateKey, 'RS256', 'rsa'),
      resolver,
      expectations,
    );
    expect(result.emailVerified).toBe(false);
  });

  it('rejects malformed tokens', async () => {
    expect(await reason('a.b')).toMatch(/compact/);
    expect(await reason('e30.e30.')).toMatch(/compact/);
    expect(await reason('bm90IGpzb24.e30.c2ln')).toMatch(/JSON/);
  });
});
