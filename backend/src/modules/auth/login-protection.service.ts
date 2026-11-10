import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User } from '@prisma/client';
import { HashingService } from '../../infra/crypto/hashing.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { UsersService } from '../users/users.service';
import { AccountDisabledError, AccountLockedError, InvalidCredentialsError } from './auth.errors';
import { evaluateFailure, isLocked, LockoutSettings, retryAfterSeconds } from './lockout.policy';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

// Password verification with account lockout. Unknown emails and password-less accounts still pay
// for one argon2 verification so response times do not reveal which emails are registered.
@Injectable()
export class LoginProtectionService implements OnModuleInit {
  private dummyHash?: Promise<string>;
  private readonly settings: LockoutSettings;

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly hashing: HashingService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.settings = {
      maxFailedLogins: config.get<number>('security.maxFailedLogins') ?? 5,
      lockoutMinutes: config.get<number>('security.lockoutMinutes') ?? 15,
    };
  }

  onModuleInit(): void {
    this.dummyHash = this.hashing.hashPassword(this.hashing.randomToken(24));
  }

  async verifyPasswordLogin(email: string, password: string, meta: RequestMeta): Promise<User> {
    const user = await this.users.findByEmail(email);
    if (!user?.passwordHash) {
      await this.hashing.verifyPassword(await this.getDummyHash(), password);
      await this.audit.record({
        actorUserId: user?.id,
        action: 'auth.login_failed',
        resourceType: 'user',
        resourceId: user?.id,
        metadata: { reason: user ? 'no_password' : 'unknown_email' },
        ...meta,
      });
      throw new InvalidCredentialsError();
    }
    this.assertNotLocked(user);
    const ok = await this.hashing.verifyPassword(user.passwordHash, password);
    if (!ok) {
      await this.recordFailure(user.id, meta, 'bad_password');
      throw new InvalidCredentialsError();
    }
    if (!user.isActive) {
      throw new AccountDisabledError();
    }
    return user;
  }

  assertNotLocked(user: Pick<User, 'lockedUntil'>): void {
    if (user.lockedUntil && isLocked(user.lockedUntil)) {
      throw new AccountLockedError(retryAfterSeconds(user.lockedUntil));
    }
  }

  // Counts one failed attempt. When the threshold is reached the account is locked and the caller
  // receives ACCOUNT_LOCKED instead of the generic error.
  async recordFailure(userId: string, meta: RequestMeta, reason: string): Promise<void> {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    const outcome = evaluateFailure(updated.failedLoginCount, this.settings);
    await this.audit.record({
      actorUserId: userId,
      action: 'auth.login_failed',
      resourceType: 'user',
      resourceId: userId,
      metadata: { reason, failedLoginCount: updated.failedLoginCount },
      ...meta,
    });
    if (!outcome.locked || !outcome.lockedUntil) {
      return;
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: outcome.failedLoginCount, lockedUntil: outcome.lockedUntil },
    });
    await this.audit.record({
      actorUserId: userId,
      action: 'auth.locked',
      resourceType: 'user',
      resourceId: userId,
      metadata: { lockedUntil: outcome.lockedUntil.toISOString(), reason },
      ...meta,
    });
    throw new AccountLockedError(retryAfterSeconds(outcome.lockedUntil));
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= this.hashing.hashPassword(this.hashing.randomToken(24));
    return this.dummyHash;
  }
}
