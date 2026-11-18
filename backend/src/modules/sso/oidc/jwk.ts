import { createPublicKey, JsonWebKey, KeyObject } from 'node:crypto';

export interface Jwk {
  kty?: string;
  kid?: string;
  use?: string;
  alg?: string;
  n?: string;
  e?: string;
  crv?: string;
  x?: string;
  y?: string;
  d?: string;
}

export type JwsAlgorithm = 'RS256' | 'ES256';

export const SUPPORTED_ALGORITHMS: readonly JwsAlgorithm[] = ['RS256', 'ES256'];
const MIN_RSA_BITS = 2048;

export class JwkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JwkError';
  }
}

const B64URL = /^[A-Za-z0-9_-]+$/;

// Converts a public signing JWK into a KeyObject. Only RSA and P-256 keys are accepted, private
// members are never imported, and keys marked for encryption are refused.
export function jwkToPublicKey(jwk: Jwk): KeyObject {
  if (jwk.use !== undefined && jwk.use !== 'sig') {
    throw new JwkError('The key is not a signing key');
  }
  let material: JsonWebKey;
  if (jwk.kty === 'RSA') {
    if (!jwk.n || !jwk.e || !B64URL.test(jwk.n) || !B64URL.test(jwk.e)) {
      throw new JwkError('RSA keys need base64url n and e');
    }
    material = { kty: 'RSA', n: jwk.n, e: jwk.e };
  } else if (jwk.kty === 'EC') {
    if (jwk.crv !== 'P-256' || !jwk.x || !jwk.y || !B64URL.test(jwk.x) || !B64URL.test(jwk.y)) {
      throw new JwkError('EC keys must be P-256 with base64url x and y');
    }
    material = { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
  } else {
    throw new JwkError(`Unsupported key type ${String(jwk.kty)}`);
  }
  let key: KeyObject;
  try {
    key = createPublicKey({ key: material, format: 'jwk' });
  } catch {
    throw new JwkError('The key material is invalid');
  }
  if (key.asymmetricKeyType === 'rsa') {
    if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < MIN_RSA_BITS) {
      throw new JwkError('RSA keys must have at least 2048 bits');
    }
  }
  return key;
}

// The algorithm in the token header must agree with the key type, so an attacker cannot ask for
// a different verification algorithm than the key was published for.
export function keyMatchesAlgorithm(key: KeyObject, alg: JwsAlgorithm): boolean {
  if (alg === 'RS256') {
    return key.asymmetricKeyType === 'rsa';
  }
  return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1';
}

export function isSupportedAlgorithm(alg: unknown): alg is JwsAlgorithm {
  return typeof alg === 'string' && (SUPPORTED_ALGORITHMS as readonly string[]).includes(alg);
}
