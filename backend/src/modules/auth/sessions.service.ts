import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { AuditService } from '../audit/audit.service';
import { RequestMeta } from './login-protection.service';
import { TokenService } from './token.service';

const MAX_LISTED_SESSIONS = 100;

@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
  ) {}

  // Each refresh rotation creates a row, but only the newest row of a family is unrevoked, so the
  // active rows are exactly one per signed in device.
  async list(userId: string, currentFamilyId?: string) {
    const sessions = await this.prisma.refreshSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      take: MAX_LISTED_SESSIONS,
      select: {
        id: true,
        familyId: true,
        userAgent: true,
        ipAddress: true,
        createdAt: true,
        expiresAt: true,
      },
    });
    return sessions.map((s) => ({
      id: s.id,
      userAgent: s.userAgent,
      ip: s.ipAddress,
      createdAt: s.createdAt,
      expiresAt: s.expiresAt,
      current: Boolean(currentFamilyId && s.familyId === currentFamilyId),
    }));
  }

  async revoke(userId: string, sessionId: string, meta: RequestMeta): Promise<void> {
    const session = await this.prisma.refreshSession.findFirst({
      where: { id: sessionId, userId },
      select: { familyId: true },
    });
    if (!session) {
      throw new NotFoundDomainError('Session', sessionId);
    }
    await this.tokens.revokeFamily(session.familyId);
    await this.audit.record({
      actorUserId: userId,
      action: 'auth.session_revoked',
      resourceType: 'session',
      resourceId: sessionId,
      ...meta,
    });
  }
}
