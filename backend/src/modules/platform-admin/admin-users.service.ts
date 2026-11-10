import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ForbiddenDomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { paginate } from '../../common/dto/pagination.dto';
import { PrincipalService } from '../auth/principal.service';
import { TokenService } from '../auth/token.service';
import { AdminUsersQueryDto } from './platform-admin.dto';

const USER_SUMMARY = {
  id: true,
  email: true,
  fullName: true,
  isActive: true,
  isPlatformAdmin: true,
  emailVerifiedAt: true,
  mfaEnabledAt: true,
  failedLoginCount: true,
  lockedUntil: true,
  lastLoginAt: true,
  createdAt: true,
  _count: { select: { memberships: true } },
} satisfies Prisma.UserSelect;

@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly principals: PrincipalService,
  ) {}

  async list(query: AdminUsersQueryDto) {
    const email = query.email?.trim().toLowerCase();
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(email ? { email: { contains: email, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
        select: USER_SUMMARY,
      }),
      this.prisma.user.count({ where }),
    ]);
    const views = items.map(({ _count, mfaEnabledAt, ...rest }) => ({
      ...rest,
      mfaEnabled: Boolean(mfaEnabledAt),
      organizationCount: _count.memberships,
    }));
    return paginate(views, total, query);
  }

  // Locking disables the account outright: sign in is refused, refresh sessions are revoked and
  // outstanding access tokens stop working as soon as the cached user state is dropped.
  async lock(actorUserId: string | undefined, userId: string) {
    if (actorUserId === userId) {
      throw new ForbiddenDomainError('You cannot lock your own account');
    }
    await this.requireUser(userId);
    await this.prisma.user.update({ where: { id: userId }, data: { isActive: false } });
    const revokedSessions = await this.tokens.revokeAllForUser(userId);
    await this.principals.invalidateUser(userId);
    return { id: userId, isActive: false, revokedSessions };
  }

  async unlock(userId: string) {
    await this.requireUser(userId);
    await this.prisma.user.update({
      where: { id: userId },
      data: { isActive: true, failedLoginCount: 0, lockedUntil: null },
    });
    await this.principals.invalidateUser(userId);
    return { id: userId, isActive: true };
  }

  private async requireUser(userId: string): Promise<void> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundDomainError('User', userId);
    }
  }
}
