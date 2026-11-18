import { Injectable } from '@nestjs/common';
import { domainMatches, normalizeDomain, txtRecordsContain } from '../domains';
import { ssoErrors } from '../sso.errors';
import { DnsTxtResolver } from './dns-txt-resolver';
import { SsoConnectionsService, SsoConnectionView } from './sso-connections.service';

export interface VerificationOutcome {
  verified: boolean;
  connection: SsoConnectionView;
}

// Proves control of an email domain through a TXT record on the domain itself containing
// whatsapp-communication-engine-verification=<token>. Only verified domains route logins and enforcement.
@Injectable()
export class DomainVerificationService {
  constructor(
    private readonly connections: SsoConnectionsService,
    private readonly resolver: DnsTxtResolver,
  ) {}

  async verify(organizationId: string, connectionId: string, rawDomain: string) {
    const row = await this.connections.require(organizationId, connectionId);
    const domain = normalizeDomain(rawDomain);
    if (!domain || !row.domains.includes(domain)) {
      throw ssoErrors.configInvalid('The domain is not listed on this connection');
    }
    const config = this.connections.decode(row);
    if (domainMatches(domain, config.verifiedDomains)) {
      return {
        domain,
        verified: true,
        connection: await this.connections.get(organizationId, connectionId),
      };
    }
    const token = config.domainTokens[domain];
    const records = await this.resolver.resolveTxt(domain);
    if (!token || !txtRecordsContain(records, token)) {
      throw ssoErrors.verificationFailed(domain);
    }
    const connection = await this.connections.markDomainVerified(row, config, domain);
    return { domain, verified: true, connection };
  }
}
