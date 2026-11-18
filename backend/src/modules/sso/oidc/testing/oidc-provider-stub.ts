import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { JwsAlgorithm } from '../jwk';
import { pkceChallenge } from '../pkce';
import { publicJwkOf, signTestJwt } from './oidc-test-tokens';

interface PendingCode {
  claims: Record<string, unknown>;
  challenge: string;
  redirectUri: string;
  alg: JwsAlgorithm;
}

// A minimal OpenID provider on 127.0.0.1 for end to end tests: discovery, JWKS with an RSA and a
// P-256 key, and a token endpoint that checks the client secret, the code and the PKCE verifier.
export class OidcProviderStub {
  readonly clientId = 'whatsapp-communication-engine-client';
  readonly clientSecret = 'stub-client-secret';
  readonly rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  readonly ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  issuer = '';
  tokenRequests = 0;
  private server?: Server;
  private readonly codes = new Map<string, PendingCode>();

  async start(): Promise<string> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    this.issuer = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this.issuer;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) =>
      this.server ? this.server.close(() => resolve()) : resolve(),
    );
  }

  // Plays the user signing in at the provider: reads the authorization request and returns what
  // the provider would send back to the redirect URI.
  authorize(
    authorizationUrl: string,
    claims: Record<string, unknown>,
    alg: JwsAlgorithm = 'RS256',
  ): { code: string; state: string; params: URLSearchParams } {
    const params = new URL(authorizationUrl).searchParams;
    const code = randomBytes(16).toString('hex');
    const now = Math.floor(Date.now() / 1000);
    this.codes.set(code, {
      claims: {
        iss: this.issuer,
        aud: this.clientId,
        nonce: params.get('nonce'),
        iat: now,
        exp: now + 300,
        ...claims,
      },
      challenge: params.get('code_challenge') ?? '',
      redirectUri: params.get('redirect_uri') ?? '',
      alg,
    });
    return { code, state: params.get('state') ?? '', params };
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'GET' && path === '/.well-known/openid-configuration') {
      return this.json(res, 200, {
        issuer: this.issuer,
        authorization_endpoint: `${this.issuer}/authorize`,
        token_endpoint: `${this.issuer}/token`,
        jwks_uri: `${this.issuer}/jwks`,
      });
    }
    if (req.method === 'GET' && path === '/jwks') {
      return this.json(res, 200, {
        keys: [publicJwkOf(this.rsa.publicKey, 'rsa-1'), publicJwkOf(this.ec.publicKey, 'ec-1')],
      });
    }
    if (req.method === 'POST' && path === '/token') {
      this.tokenRequests += 1;
      const form = new URLSearchParams(await readBody(req));
      const pending = this.codes.get(form.get('code') ?? '');
      this.codes.delete(form.get('code') ?? '');
      const valid =
        pending &&
        form.get('grant_type') === 'authorization_code' &&
        form.get('client_id') === this.clientId &&
        form.get('client_secret') === this.clientSecret &&
        form.get('redirect_uri') === pending.redirectUri &&
        pkceChallenge(form.get('code_verifier') ?? '') === pending.challenge;
      if (!valid || !pending) {
        return this.json(res, 400, { error: 'invalid_grant' });
      }
      const key = pending.alg === 'ES256' ? this.ec.privateKey : this.rsa.privateKey;
      const kid = pending.alg === 'ES256' ? 'ec-1' : 'rsa-1';
      return this.json(res, 200, {
        access_token: 'stub-access-token',
        token_type: 'Bearer',
        id_token: signTestJwt(pending.claims, key, pending.alg, kid),
      });
    }
    return this.json(res, 404, { error: 'not_found' });
  }

  private json(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk: Buffer) => (data += chunk.toString('utf8')));
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}
