import { Injectable } from '@nestjs/common';
import { RedisService } from '../../../infra/redis/redis.service';
import { AuditService } from '../../audit/audit.service';
import { AuthService } from '../../auth/auth.service';
import { RequestMeta } from '../../auth/login-protection.service';
import { TokenService } from '../../auth/token.service';
import { UserSecurityStateService } from '../../auth/user-security-state.service';
import { randomUrlToken } from '../oidc/pkce';
import { ssoErrors } from '../sso.errors';
import { SsoUrls } from '../sso-urls';
import { hashState, sameHash, VerifiedSsoIdentity } from './sso-identity';
import { SsoProvisioningService } from './sso-provisioning.service';

const EXCHANGE_TTL_SECONDS = 60;

type LoginResult = Awaited<ReturnType<AuthService['completeSsoLogin']>>;

interface StoredExchange {
  stateHash: string;
  result: LoginResult;
}

// Finishes an SSO login and hands the result to the browser without putting tokens in a URL:
// the callback redirects with a one time code that is valid for 60 seconds and only together
// with the state the browser received when it started the login.
@Injectable()
export class SsoSessionService {
  constructor(
    private readonly provisioning: SsoProvisioningService,
    private readonly auth: AuthService,
    private readonly tokens: TokenService,
    private readonly userState: UserSecurityStateService,
    private readonly redis: RedisService,
    private readonly urls: SsoUrls,
    private readonly audit: AuditService,
  ) {}

  async finish(identity: VerifiedSsoIdentity, meta: RequestMeta): Promise<string> {
    const user = await this.provisioning.provision(identity, meta);
    const trustIdpMfa = identity.config.trustIdpMfa;
    const method = identity.protocol === 'OIDC' ? 'sso_oidc' : 'sso_saml';
    const result = await this.auth.completeSsoLogin(user, meta, method, trustIdpMfa);
    if (trustIdpMfa && 'tokens' in result) {
      const sessionId = this.tokens.decodeAccess(result.tokens.accessToken)?.sid;
      if (sessionId) {
        await this.userState.markSsoMfaTrusted(sessionId, identity.connection.organizationId);
      }
    }
    const code = randomUrlToken(32);
    const stored: StoredExchange = { stateHash: hashState(identity.state), result };
    await this.redis.setJson(this.codeKey(code), stored, EXCHANGE_TTL_SECONDS);
    return this.urls.frontendComplete({ code });
  }

  async exchange(code: string, state: string): Promise<LoginResult> {
    const raw = await this.redis.client.getdel(this.codeKey(code));
    if (!raw) {
      throw ssoErrors.codeInvalid();
    }
    const stored = JSON.parse(raw) as StoredExchange;
    if (!sameHash(hashState(state), stored.stateHash)) {
      throw ssoErrors.codeInvalid();
    }
    return stored.result;
  }

  async failureRedirect(
    errorCode: string,
    meta: RequestMeta,
    context: { protocol: string; connectionId?: string; organizationId?: string },
  ): Promise<string> {
    await this.audit.record({
      organizationId: context.organizationId,
      action: 'auth.sso_failed',
      resourceType: 'sso_connection',
      resourceId: context.connectionId,
      metadata: { protocol: context.protocol, errorCode },
      ...meta,
    });
    return this.urls.frontendComplete({ error: errorCode });
  }

  private codeKey(code: string): string {
    return this.redis.key('sso', 'exchange', hashState(code));
  }
}
