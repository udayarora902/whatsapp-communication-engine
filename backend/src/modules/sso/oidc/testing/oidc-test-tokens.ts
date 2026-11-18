import { KeyObject, sign } from 'node:crypto';
import { Jwk, JwsAlgorithm } from '../jwk';

// Signs compact JWS tokens for tests, the way an identity provider would.
export function signTestJwt(
  payload: Record<string, unknown>,
  key: KeyObject,
  alg: JwsAlgorithm | 'HS256' | 'none',
  kid?: string,
): string {
  const header = Buffer.from(JSON.stringify({ alg, typ: 'JWT', ...(kid ? { kid } : {}) })).toString(
    'base64url',
  );
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const input = `${header}.${body}`;
  let signature: Buffer;
  if (alg === 'ES256') {
    signature = sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  } else if (alg === 'RS256') {
    signature = sign('RSA-SHA256', Buffer.from(input), key);
  } else {
    signature = Buffer.from('forged');
  }
  return `${input}.${signature.toString('base64url')}`;
}

export function publicJwkOf(publicKey: KeyObject, kid: string): Jwk {
  return { ...(publicKey.export({ format: 'jwk' }) as Jwk), kid, use: 'sig' };
}
