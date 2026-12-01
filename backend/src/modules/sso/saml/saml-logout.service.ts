import { Injectable, Logger } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain.errors';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { RedisService } from '../../../infra/redis/redis.service';
import { AuditService } from '../../audit/audit.service';
import { RequestMeta } from '../../auth/login-protection.service';
import { TokenService } from '../../auth/token.service';
import { SsoDirectoryService } from '../directory/sso-directory.service';
import { hashState } from '../login/sso-identity';
import { SamlConfig } from '../sso-config';
import { ssoErrors } from '../sso.errors';
import { SsoUrls } from '../sso-urls';
import { activeIdpKeys, idpCertificatesOf } from './idp-certificate';
import { SamlValidationError } from './saml-errors';
import {
  buildLogoutRequest,
  MAX_LOGOUT_RESPONSE_BYTES,
  validateLogoutResponse,
} from './saml-logout';

const REQUEST_TTL_SECONDS = 600;

interface StoredLogout {
  connectionId: string;
  userId: string;
}

export interface SamlLogoutBody {
  SAMLResponse?: unknown;
  RelayState?: unknown;
}

// SP initiated single logout. The local session family is revoked first, so the user is signed
// out here even when the IdP never answers; the IdP round trip then ends the IdP session too.
@Injectable()
export class SamlLogoutService {
  private readonly logger = new Logger(SamlLogoutService.name);

  constructor(
    private readonly directory: SsoDirectoryService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly urls: SsoUrls,
  ) {}

  async start(
    connectionId: string,
    userId: string,
    familyId: string | undefined,
    meta: RequestMeta,
  ): Promise<{ revoked: boolean; redirectUrl: string | null }> {
    const found = await this.directory.findById(connectionId);
    const identity = await this.prisma.userIdentity.findFirst({
      where: { connectionId, userId },
      select: { subject: true },
    });
    // A user may only start logout on a connection they signed in through.
    if (!found || found.config.protocol !== 'SAML' || !identity) {
      throw ssoErrors.notConfigured();
    }
    if (familyId) {
      await this.tokens.revokeFamily(familyId);
    }
    const config: SamlConfig = found.config;
    let redirectUrl: string | null = null;
    if (config.idpSloUrl && found.connection.isActive) {
      const request = buildLogoutRequest({
        spEntityId: this.urls.samlSpEntityId(connectionId),
        idpSloUrl: config.idpSloUrl,
        nameId: identity.subject,
      });
      const stored: StoredLogout = { connectionId, userId };
      await this.redis.setJson(this.requestKey(request.requestId), stored, REQUEST_TTL_SECONDS);
      redirectUrl = request.redirectUrl;
    }
    await this.audit.record({
      organizationId: found.connection.organizationId,
      actorUserId: userId,
      action: 'auth.sso_logout',
      resourceType: 'sso_connection',
      resourceId: connectionId,
      metadata: { protocol: 'SAML', singleLogout: redirectUrl !== null },
      ...meta,
    });
    return { revoked: Boolean(familyId), redirectUrl };
  }

  // Returns the frontend URL the browser is sent to; failures carry an error code, never details.
  async complete(connectionId: string, body: SamlLogoutBody): Promise<string> {
    try {
      await this.verify(connectionId, body);
      return this.urls.frontendLoggedOut({ status: 'success' });
    } catch (error) {
      const code = error instanceof DomainError ? error.code : 'SSO_FAILED';
      if (!(error instanceof DomainError)) {
        this.logger.error(`SAML logout response failed: ${(error as Error).message}`);
      }
      return this.urls.frontendLoggedOut({ error: code });
    }
  }

  private async verify(connectionId: string, body: SamlLogoutBody): Promise<void> {
    const found = await this.directory.findById(connectionId);
    if (!found || found.config.protocol !== 'SAML' || !found.config.idpSloUrl) {
      throw ssoErrors.notConfigured();
    }
    const encoded =
      typeof body.SAMLResponse === 'string' ? body.SAMLResponse.replace(/\s+/g, '') : '';
    if (
      !encoded ||
      encoded.length > (MAX_LOGOUT_RESPONSE_BYTES * 4) / 3 + 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
    ) {
      throw ssoErrors.samlInvalid('MALFORMED');
    }
    const keys = activeIdpKeys(idpCertificatesOf(found.config));
    if (keys.length === 0) {
      throw ssoErrors.samlInvalid('CERTIFICATE_EXPIRED');
    }
    let result;
    try {
      result = validateLogoutResponse(Buffer.from(encoded, 'base64').toString('utf8'), {
        idpEntityId: found.config.idpEntityId,
        sloUrl: this.urls.samlSloUrl(connectionId),
        key: keys,
      });
    } catch (error) {
      if (error instanceof SamlValidationError) {
        throw ssoErrors.samlInvalid(error.reason);
      }
      throw error;
    }
    const raw = await this.redis.client.getdel(this.requestKey(result.inResponseTo));
    const stored = raw ? (JSON.parse(raw) as StoredLogout) : null;
    if (!stored || stored.connectionId !== connectionId) {
      throw ssoErrors.replay();
    }
    if (!result.success) {
      throw ssoErrors.samlInvalid('STATUS_NOT_SUCCESS');
    }
  }

  private requestKey(requestId: string): string {
    return this.redis.key('sso', 'saml-logout', hashState(requestId));
  }
}
