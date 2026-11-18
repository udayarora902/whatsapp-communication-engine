import { KeyObject, timingSafeEqual, verify } from 'node:crypto';
import { isSupportedAlgorithm, JwsAlgorithm, keyMatchesAlgorithm } from './jwk';

export interface IdTokenExpectations {
  issuer: string;
  clientId: string;
  nonce: string;
  nowMs?: number;
  skewSeconds?: number;
}

export interface IdTokenClaims {
  sub: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  iss: string;
  exp: number;
}

export type KeyResolver = (kid: string | undefined, alg: JwsAlgorithm) => Promise<KeyObject>;

export class IdTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IdTokenError';
  }
}

interface DecodedJws {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signingInput: string;
  signature: Buffer;
}

function decodeSegment(segment: string, label: string): Record<string, unknown> {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new IdTokenError(`The ${label} is not base64url`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  } catch {
    throw new IdTokenError(`The ${label} is not JSON`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new IdTokenError(`The ${label} is not an object`);
  }
  return parsed as Record<string, unknown>;
}

export function decodeJws(token: string): DecodedJws {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[2] || !/^[A-Za-z0-9_-]+$/.test(parts[2])) {
    throw new IdTokenError('The token is not a compact JWS');
  }
  return {
    header: decodeSegment(parts[0], 'header'),
    payload: decodeSegment(parts[1], 'payload'),
    signingInput: `${parts[0]}.${parts[1]}`,
    signature: Buffer.from(parts[2], 'base64url'),
  };
}

// ES256 signatures in a JWS are the raw 64 byte r and s concatenation (IEEE P1363), not DER.
export function verifyJwsSignature(
  alg: JwsAlgorithm,
  key: KeyObject,
  signingInput: string,
  signature: Buffer,
): boolean {
  if (!keyMatchesAlgorithm(key, alg)) {
    return false;
  }
  const data = Buffer.from(signingInput, 'ascii');
  if (alg === 'ES256') {
    return (
      signature.length === 64 &&
      verify('sha256', data, { key, dsaEncoding: 'ieee-p1363' }, signature)
    );
  }
  return verify('RSA-SHA256', data, key, signature);
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function numericClaim(payload: Record<string, unknown>, name: string): number {
  const value = payload[name];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new IdTokenError(`The ${name} claim is missing`);
  }
  return value;
}

// OpenID Connect Core 3.1.3.7: issuer, audience, authorized party, expiry, issue time and nonce.
export function validateIdTokenClaims(
  payload: Record<string, unknown>,
  exp: IdTokenExpectations,
): IdTokenClaims {
  const nowSeconds = (exp.nowMs ?? Date.now()) / 1000;
  const skew = exp.skewSeconds ?? 60;
  if (payload.iss !== exp.issuer) {
    throw new IdTokenError('The issuer does not match');
  }
  const aud = payload.aud;
  const audiences = Array.isArray(aud) ? aud : [aud];
  if (!audiences.includes(exp.clientId)) {
    throw new IdTokenError('The audience does not include this client');
  }
  if ((audiences.length > 1 || payload.azp !== undefined) && payload.azp !== exp.clientId) {
    throw new IdTokenError('The authorized party is not this client');
  }
  const expiresAt = numericClaim(payload, 'exp');
  if (expiresAt + skew <= nowSeconds) {
    throw new IdTokenError('The token has expired');
  }
  if (numericClaim(payload, 'iat') - skew > nowSeconds) {
    throw new IdTokenError('The token was issued in the future');
  }
  if (typeof payload.nonce !== 'string' || !safeEqual(payload.nonce, exp.nonce)) {
    throw new IdTokenError('The nonce does not match');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 255) {
    throw new IdTokenError('The subject is missing');
  }
  const verified = payload.email_verified;
  return {
    sub: payload.sub,
    iss: payload.iss,
    exp: expiresAt,
    email: typeof payload.email === 'string' ? payload.email.toLowerCase() : undefined,
    emailVerified: verified === undefined ? undefined : verified === true || verified === 'true',
    name: typeof payload.name === 'string' ? payload.name.slice(0, 200) : undefined,
  };
}

export async function verifyIdToken(
  token: string,
  resolveKey: KeyResolver,
  exp: IdTokenExpectations,
): Promise<IdTokenClaims> {
  const jws = decodeJws(token);
  const alg = jws.header.alg;
  if (!isSupportedAlgorithm(alg)) {
    throw new IdTokenError('The signing algorithm is not accepted');
  }
  if (jws.header.crit !== undefined) {
    throw new IdTokenError('Critical header parameters are not supported');
  }
  const kid = typeof jws.header.kid === 'string' ? jws.header.kid : undefined;
  const key = await resolveKey(kid, alg);
  if (!verifyJwsSignature(alg, key, jws.signingInput, jws.signature)) {
    throw new IdTokenError('The signature is invalid');
  }
  return validateIdTokenClaims(jws.payload, exp);
}
