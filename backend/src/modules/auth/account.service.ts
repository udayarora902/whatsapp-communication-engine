import { Injectable } from '@nestjs/common';
import { VerificationTokenType } from '@prisma/client';
import { HashingService } from '../../infra/crypto/hashing.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { RateLimitedDomainError } from '../../common/errors/domain.errors';
import { AuditService } from '../audit/audit.service';
import { UsersService } from '../users/users.service';
import { AuthEmailsService } from './auth-emails.service';
import { InvalidCredentialsError } from './auth.errors';
import { RequestMeta } from './login-protection.service';
import { TokenService } from './token.service';
import { UserSecurityStateService } from './user-security-state.service';
import { VerificationTokensService } from './verification-tokens.service';

const RESEND_LIMIT = 3;
const RESEND_WINDOW_SECONDS = 3600;

// Email verification and password lifecycle. Every password change stamps passwordChangedAt, which
// invalidates access tokens issued earlier, and revokes all refresh sessions.
@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly hashing: HashingService,
    private readonly redis: RedisService,
    private readonly tokens: TokenService,
    private readonly verification: VerificationTokensService,
    private readonly emails: AuthEmailsService,
    private readonly userState: UserSecurityStateService,
    private readonly audit: AuditService,
  ) {}

  async sendVerificationEmail(user: {
    id: string;
    email: string;
    fullName: string;
  }): Promise<string> {
    const token = await this.verification.issue(user.id, VerificationTokenType.EMAIL_VERIFY);
    await this.emails.sendVerification(user, token);
    return token;
  }

  async verifyEmail(token: string, meta: RequestMeta): Promise<void> {
    const record = await this.verification.consume(token, VerificationTokenType.EMAIL_VERIFY);
    await this.prisma.user.update({
      where: { id: record.userId },
      data: { emailVerifiedAt: new Date() },
    });
    await this.audit.record({
      actorUserId: record.userId,
      action: 'auth.email_verified',
      resourceType: 'user',
      resourceId: record.userId,
      ...meta,
    });
  }

  // Always succeeds from the caller's point of view so it cannot be used to probe for accounts.
  async resendVerification(email: string, meta: RequestMeta): Promise<string | null> {
    await this.enforceResendLimit(email);
    const user = await this.users.findByEmail(email);
    if (!user || user.emailVerifiedAt || !user.isActive) {
      return null;
    }
    const token = await this.sendVerificationEmail(user);
    await this.audit.record({
      actorUserId: user.id,
      action: 'auth.verification_resent',
      resourceType: 'user',
      resourceId: user.id,
      ...meta,
    });
    return token;
  }

  async requestPasswordReset(email: string, meta: RequestMeta): Promise<string | null> {
    const user = await this.users.findByEmail(email);
    if (!user || !user.isActive) {
      return null;
    }
    const token = await this.verification.issue(user.id, VerificationTokenType.PASSWORD_RESET);
    await this.emails.sendPasswordReset(user, token);
    await this.audit.record({
      actorUserId: user.id,
      action: 'auth.password_reset_requested',
      resourceType: 'user',
      resourceId: user.id,
      ...meta,
    });
    return token;
  }

  async resetPassword(token: string, password: string, meta: RequestMeta): Promise<void> {
    const record = await this.verification.consume(token, VerificationTokenType.PASSWORD_RESET);
    // A successful reset proves control of the mailbox, so an automatic lockout is lifted too.
    await this.setPassword(record.userId, password, { failedLoginCount: 0, lockedUntil: null });
    await this.audit.record({
      actorUserId: record.userId,
      action: 'auth.password_reset',
      resourceType: 'user',
      resourceId: record.userId,
      ...meta,
    });
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    meta: RequestMeta,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const ok =
      user.passwordHash && (await this.hashing.verifyPassword(user.passwordHash, currentPassword));
    if (!ok) {
      throw new InvalidCredentialsError('Current password is incorrect');
    }
    await this.setPassword(userId, newPassword);
    await this.audit.record({
      actorUserId: userId,
      action: 'auth.password_changed',
      resourceType: 'user',
      resourceId: userId,
      ...meta,
    });
  }

  private async setPassword(
    userId: string,
    password: string,
    extra: { failedLoginCount?: number; lockedUntil?: null } = {},
  ): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: await this.hashing.hashPassword(password),
        passwordChangedAt: new Date(),
        ...extra,
      },
    });
    await this.userState.invalidate(userId);
    await this.tokens.revokeAllForUser(userId);
  }

  private async enforceResendLimit(email: string): Promise<void> {
    const key = this.redis.key(
      'ratelimit',
      'verify-resend',
      this.hashing.sha256(email.toLowerCase()),
    );
    const count = await this.redis.client.incr(key);
    if (count === 1) {
      await this.redis.client.expire(key, RESEND_WINDOW_SECONDS);
    }
    if (count > RESEND_LIMIT) {
      throw new RateLimitedDomainError('Too many verification emails requested. Try again later.');
    }
  }
}
