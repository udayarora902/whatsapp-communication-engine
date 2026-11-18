import { Injectable } from '@nestjs/common';
import { ActorType } from '@prisma/client';
import { RedisService } from '../../infra/redis/redis.service';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';

export interface AgencyRequestInfo {
  method: string;
  path: string;
  ipAddress?: string;
  userAgent?: string;
}

const READ_DEDUPE_SECONDS = 600;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Writes an audit entry in the client organization for agency access. Every state changing
// request is recorded; reads are recorded once per user and client every ten minutes so browsing
// does not flood the log while each access session stays visible.
@Injectable()
export class AgencyAccessAuditor {
  constructor(
    private readonly redis: RedisService,
    private readonly audit: AuditService,
  ) {}

  async record(
    principal: AuthPrincipal,
    agencyOrganizationId: string,
    request: AgencyRequestInfo,
  ): Promise<void> {
    const organizationId = principal.organizationId;
    if (!organizationId || !principal.userId) {
      return;
    }
    const method = request.method.toUpperCase();
    if (SAFE_METHODS.has(method)) {
      const key = this.redis.key('agency-audit', principal.userId, organizationId);
      const fresh = await this.redis.client.set(key, '1', 'EX', READ_DEDUPE_SECONDS, 'NX');
      if (fresh !== 'OK') {
        return;
      }
    }
    await this.audit.record({
      organizationId,
      actorUserId: principal.userId,
      actorType: ActorType.USER,
      actorId: principal.userId,
      action: 'agency.access',
      resourceType: 'organization',
      resourceId: organizationId,
      metadata: {
        via: 'agency',
        agencyOrganizationId,
        roleKey: principal.roleKey,
        method,
        path: request.path.slice(0, 200),
      },
      ipAddress: request.ipAddress,
      userAgent: request.userAgent,
    });
  }
}
