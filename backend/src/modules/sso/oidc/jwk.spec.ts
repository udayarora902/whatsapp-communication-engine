import { generateKeyPairSync } from 'node:crypto';
import { JwkError, jwkToPublicKey, keyMatchesAlgorithm } from './jwk';
import { publicJwkOf } from './testing/oidc-test-tokens';

describe('jwkToPublicKey', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });

  it('imports RSA and P-256 signing keys', () => {
    const rsaKey = jwkToPublicKey(publicJwkOf(rsa.publicKey, 'r1'));
    expect(rsaKey.asymmetricKeyType).toBe('rsa');
    expect(keyMatchesAlgorithm(rsaKey, 'RS256')).toBe(true);
    expect(keyMatchesAlgorithm(rsaKey, 'ES256')).toBe(false);
    const ecKey = jwkToPublicKey(publicJwkOf(ec.publicKey, 'e1'));
    expect(keyMatchesAlgorithm(ecKey, 'ES256')).toBe(true);
    expect(keyMatchesAlgorithm(ecKey, 'RS256')).toBe(false);
  });

  it('never imports private key members', () => {
    const jwk = { ...(rsa.privateKey.export({ format: 'jwk' }) as Record<string, string>) };
    const key = jwkToPublicKey(jwk);
    expect(key.type).toBe('public');
  });

  it('rejects encryption keys, weak RSA keys, other curves and symmetric keys', () => {
    expect(() => jwkToPublicKey({ ...publicJwkOf(rsa.publicKey, 'r1'), use: 'enc' })).toThrow(
      JwkError,
    );
    const weak = generateKeyPairSync('rsa', { modulusLength: 1024 });
    expect(() => jwkToPublicKey(publicJwkOf(weak.publicKey, 'w'))).toThrow(/2048/);
    const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' });
    expect(() => jwkToPublicKey(publicJwkOf(p384.publicKey, 'p'))).toThrow(JwkError);
    expect(() => jwkToPublicKey({ kty: 'oct' })).toThrow(JwkError);
    expect(() => jwkToPublicKey({ kty: 'RSA', n: 'not base64!', e: 'AQAB' })).toThrow(JwkError);
  });
});

describe('selectKey', () => {
  // Imported lazily so the pure JWK tests above do not load the Nest service module.
  const load = () => import('./oidc-provider.service');
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const keys = [publicJwkOf(rsa.publicKey, 'r1'), publicJwkOf(ec.publicKey, 'e1')];

  it('picks keys by kid and algorithm family and refuses ambiguity', async () => {
    const { selectKey } = await load();
    expect(selectKey(keys, 'r1', 'RS256')?.asymmetricKeyType).toBe('rsa');
    expect(selectKey(keys, 'r1', 'ES256')).toBeNull();
    expect(selectKey(keys, 'missing', 'RS256')).toBeNull();
    expect(selectKey(keys, undefined, 'ES256')?.asymmetricKeyType).toBe('ec');
    const twoRsa = [...keys, publicJwkOf(rsa.publicKey, 'r2')];
    expect(selectKey(twoRsa, undefined, 'RS256')).toBeNull();
    expect(selectKey([{ ...keys[0], alg: 'RS512' }], 'r1', 'RS256')).toBeNull();
  });
});
