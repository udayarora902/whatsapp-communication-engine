import { Injectable } from '@nestjs/common';
import { RedisService } from '../../../infra/redis/redis.service';
import { SsoDirectoryService } from '../directory/sso-directory.service';
import { domainMatches, emailDomain } from '../domains';
import { hashState, sameHash, SsoStartResult, VerifiedSsoIdentity } from '../login/sso-identity';
import { randomUrlToken } from '../oidc/pkce';
import { DecodedConnection, SamlConfig } from '../sso-config';
import { ssoErrors } from '../sso.errors';
import { SsoUrls } from '../sso-urls';
import { activeIdpKeys, idpCertificatesOf } from './idp-certificate';
import { SamlValidationError } from './saml-errors';
import { buildAuthnRequest, buildSpMetadata } from './saml-request';
import { MAX_SAML_RESPONSE_BYTES, validateSamlResponse } from './saml-response';

const REQUEST_TTL_SECONDS = 600;

interface StoredRequest {
  connectionId: string;
  relayStateHash: string;
}

export interface AcsBody {
  SAMLResponse?: unknown;
  RelayState?: unknown;
}

@Injectable()
export class SamlLoginService {
  constructor(
    private readonly directory: SsoDirectoryService,
    private readonly redis: RedisService,
    private readonly urls: SsoUrls,
  ) {}

  async metadata(connectionId: string): Promise<string> {
    const found = await this.directory.findById(connectionId);
    if (!found || found.config.protocol !== 'SAML') {
      throw ssoErrors.notConfigured();
    }
    return buildSpMetadata({
      ...this.endpoints(connectionId),
      sloUrl: found.config.idpSloUrl ? this.urls.samlSloUrl(connectionId) : undefined,
    });
  }

  // SP initiated login. The request ID is remembered for ten minutes so the response must answer
  // it (InResponseTo) and can be used only once.
  async start(found: DecodedConnection): Promise<SsoStartResult> {
    const config = found.config as SamlConfig;
    const relayState = randomUrlToken(24);
    const request = buildAuthnRequest({
      ...this.endpoints(found.connection.id),
      idpSsoUrl: config.idpSsoUrl,
      relayState,
    });
    const stored: StoredRequest = {
      connectionId: found.connection.id,
      relayStateHash: hashState(relayState),
    };
    await this.redis.setJson(this.requestKey(request.requestId), stored, REQUEST_TTL_SECONDS);
    return { redirectUrl: request.redirectUrl, state: relayState };
  }

  async acs(connectionId: string, body: AcsBody): Promise<VerifiedSsoIdentity> {
    const found = await this.directory.findActive(connectionId);
    if (!found || found.config.protocol !== 'SAML') {
      throw ssoErrors.notConfigured();
    }
    const config = found.config;
    const encoded =
      typeof body.SAMLResponse === 'string' ? body.SAMLResponse.replace(/\s+/g, '') : '';
    if (
      !encoded ||
      encoded.length > (MAX_SAML_RESPONSE_BYTES * 4) / 3 + 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
    ) {
      throw ssoErrors.samlInvalid('MALFORMED');
    }
    const keys = activeIdpKeys(idpCertificatesOf(config));
    if (keys.length === 0) {
      throw ssoErrors.samlInvalid('CERTIFICATE_EXPIRED');
    }
    let result;
    try {
      result = validateSamlResponse(Buffer.from(encoded, 'base64').toString('utf8'), {
        ...this.endpoints(connectionId),
        idpEntityId: config.idpEntityId,
        key: keys,
        wantAssertionsSigned: config.wantAssertionsSigned,
        emailAttribute: config.emailAttribute,
      });
    } catch (error) {
      if (error instanceof SamlValidationError) {
        throw ssoErrors.samlInvalid(error.reason);
      }
      throw error;
    }
    const raw = await this.redis.client.getdel(this.requestKey(result.inResponseTo));
    const stored = raw ? (JSON.parse(raw) as StoredRequest) : null;
    if (!stored || stored.connectionId !== connectionId) {
      throw ssoErrors.replay();
    }
    const relayState = typeof body.RelayState === 'string' ? body.RelayState : '';
    if (!relayState || !sameHash(hashState(relayState), stored.relayStateHash)) {
      throw ssoErrors.stateInvalid();
    }
    // Defense in depth on top of the consumed request ID: an assertion ID is accepted once.
    const ttl = Math.max(60, Math.ceil((result.expiresAtMs - Date.now()) / 1000) + 120);
    const assertionKey = this.redis.key(
      'sso',
      'saml-assertion',
      connectionId,
      hashState(result.assertionId),
    );
    if ((await this.redis.client.set(assertionKey, '1', 'EX', ttl, 'NX')) !== 'OK') {
      throw ssoErrors.replay();
    }
    if (!domainMatches(emailDomain(result.email), config.verifiedDomains)) {
      throw ssoErrors.domainNotAllowed();
    }
    return {
      connection: found.connection,
      config,
      protocol: 'SAML',
      subject: result.nameId,
      email: result.email,
      fullName: result.fullName,
      state: relayState,
    };
  }

  private endpoints(connectionId: string) {
    return {
      spEntityId: this.urls.samlSpEntityId(connectionId),
      acsUrl: this.urls.samlAcsUrl(connectionId),
    };
  }

  private requestKey(requestId: string): string {
    return this.redis.key('sso', 'saml-request', hashState(requestId));
  }
}
