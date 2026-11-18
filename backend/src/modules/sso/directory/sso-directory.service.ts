import { Injectable } from '@nestjs/common';
import { SsoConnection } from '@prisma/client';
import { EncryptionService } from '../../../infra/crypto/encryption.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { runWithoutTenant } from '../../../infra/tenancy/tenant-context';
import { domainMatches, emailDomain } from '../domains';
import { decodeConfig, DecodedConnection } from '../sso-config';

// Platform wide lookups of SSO connections. Login runs before any tenant is known, and domain
// ownership is a cross tenant question, so these reads deliberately leave the tenant scope.
@Injectable()
export class SsoDirectoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
  ) {}

  decode(connection: SsoConnection): DecodedConnection {
    return { connection, config: decodeConfig(this.encryption, connection) };
  }

  // The active connection that has verified the email's domain, if any. Domains are unique among
  // active connections, so at most one matches.
  async findForEmail(email: string): Promise<DecodedConnection | null> {
    const domain = emailDomain(email);
    if (!domain) {
      return null;
    }
    const candidates = await runWithoutTenant(async () =>
      this.prisma.ssoConnection.findMany({
        where: {
          isActive: true,
          domains: { has: domain },
          organization: { isActive: true, deletedAt: null },
        },
        orderBy: { createdAt: 'asc' },
        take: 5,
      }),
    );
    for (const connection of candidates) {
      const decoded = this.decode(connection);
      if (domainMatches(domain, decoded.config.verifiedDomains)) {
        return decoded;
      }
    }
    return null;
  }

  async findActive(connectionId: string): Promise<DecodedConnection | null> {
    const connection = await runWithoutTenant(async () =>
      this.prisma.ssoConnection.findFirst({
        where: {
          id: connectionId,
          isActive: true,
          organization: { isActive: true, deletedAt: null },
        },
      }),
    );
    return connection ? this.decode(connection) : null;
  }

  async findById(connectionId: string): Promise<DecodedConnection | null> {
    const connection = await runWithoutTenant(async () =>
      this.prisma.ssoConnection.findUnique({ where: { id: connectionId } }),
    );
    return connection ? this.decode(connection) : null;
  }

  // Active connections of other organizations or other connections that already list a domain.
  async findDomainConflicts(domains: string[], excludeConnectionId?: string): Promise<string[]> {
    if (domains.length === 0) {
      return [];
    }
    const rows = await runWithoutTenant(async () =>
      this.prisma.ssoConnection.findMany({
        where: {
          isActive: true,
          domains: { hasSome: domains },
          ...(excludeConnectionId ? { id: { not: excludeConnectionId } } : {}),
        },
        select: { domains: true },
        take: 50,
      }),
    );
    const taken = new Set(rows.flatMap((r) => r.domains));
    return domains.filter((d) => taken.has(d));
  }
}
