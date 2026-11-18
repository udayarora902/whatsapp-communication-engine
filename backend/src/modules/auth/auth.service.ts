import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User, VerificationTokenType } from '@prisma/client';
import { HashingService } from '../../infra/crypto/hashing.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { DomainError } from '../../common/errors/domain.errors';
import { AuditService } from '../audit/audit.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { UsersService } from '../users/users.service';
import { AccountService } from './account.service';
import { AccountDisabledError, MfaCodeInvalidError } from './auth.errors';
import { GoogleAuthDto, LoginDto, MfaLoginDto, RegisterDto } from './dto/auth.dto';
import { GoogleAuthService } from './google-auth.service';
import { LoginProtectionService, RequestMeta } from './login-protection.service';
import { MfaService } from './mfa/mfa.service';
import { SsoPolicyService } from './sso-policy.service';
import { TokenPair, TokenService } from './token.service';
import { TOKEN_TTL_MS, VerificationTokensService } from './verification-tokens.service';

export type ClientMeta = RequestMeta;

const MAX_CHALLENGE_ATTEMPTS = 5;

export type LoginMethod =
  'password' | 'google' | 'mfa_totp' | 'mfa_recovery' | 'sso_oidc' | 'sso_saml';

@Injectable()
export class AuthService {
  private readonly exposeDevTokens: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly organizations: OrganizationsService,
    private readonly tokens: TokenService,
    private readonly hashing: HashingService,
    private readonly google: GoogleAuthService,
    private readonly audit: AuditService,
    private readonly protection: LoginProtectionService,
    private readonly verification: VerificationTokensService,
    private readonly account: AccountService,
    private readonly mfa: MfaService,
    private readonly redis: RedisService,
    private readonly ssoPolicy: SsoPolicyService,
    config: ConfigService,
  ) {
    this.exposeDevTokens = config.get<boolean>('security.exposeDevTokens') === true;
  }

  async register(dto: RegisterDto, meta: ClientMeta) {
    const existing = await this.users.findByEmail(dto.email);
    if (existing) {
      throw new DomainError(
        'EMAIL_TAKEN',
        'An account with this email already exists',
        HttpStatus.CONFLICT,
      );
    }
    await this.ssoPolicy.assertNonSsoLoginAllowed(dto.email, null, 'register', meta);
    const user = await this.users.create({
      email: dto.email,
      fullName: dto.fullName,
      passwordHash: await this.hashing.hashPassword(dto.password),
    });
    const verificationToken = await this.account.sendVerificationEmail(user);
    const organization = dto.organizationName
      ? await this.organizations.createWithOwner(dto.organizationName, user.id)
      : null;
    const pair = await this.tokens.issuePair(user.id, meta);
    await this.audit.record({
      organizationId: organization?.id,
      actorUserId: user.id,
      action: 'auth.register',
      resourceType: 'user',
      resourceId: user.id,
      ...meta,
    });
    return {
      user: this.users.toPublic(user),
      organization,
      tokens: pair,
      ...(this.exposeDevTokens ? { emailVerificationToken: verificationToken } : {}),
    };
  }

  async login(dto: LoginDto, meta: ClientMeta) {
    const user = await this.protection.verifyPasswordLogin(dto.email, dto.password, meta);
    await this.ssoPolicy.assertNonSsoLoginAllowed(user.email, user, 'password', meta);
    if (user.mfaEnabledAt) {
      return this.startMfaChallenge(user, meta, 'password');
    }
    return this.completeLogin(user, meta, 'password');
  }

  // Second step of a login for MFA users. The challenge token survives a few wrong codes so a typo
  // does not force a new password entry, and every wrong code counts towards the account lockout.
  async loginWithMfa(dto: MfaLoginDto, meta: ClientMeta) {
    if (!dto.code && !dto.recoveryCode) {
      throw new DomainError('MFA_CODE_REQUIRED', 'Provide a code or a recovery code');
    }
    const challenge = await this.verification
      .peek(dto.mfaToken, VerificationTokenType.MFA_CHALLENGE)
      .catch(() => {
        throw new DomainError(
          'MFA_TOKEN_INVALID',
          'The sign-in challenge is invalid or expired. Sign in again.',
          HttpStatus.UNAUTHORIZED,
        );
      });
    const user = await this.users.findById(challenge.userId);
    if (!user || !user.isActive) {
      throw new AccountDisabledError();
    }
    this.protection.assertNotLocked(user);
    const method = await this.mfa.verifySecondFactor(user, dto);
    if (!method) {
      await this.registerChallengeFailure(challenge.id, user.id, meta);
      throw new MfaCodeInvalidError();
    }
    await this.verification.markUsed(challenge.id);
    return this.completeLogin(user, meta, method === 'totp' ? 'mfa_totp' : 'mfa_recovery');
  }

  async loginWithGoogle(dto: GoogleAuthDto, meta: ClientMeta) {
    const identity = await this.google.verifyIdToken(dto.idToken);
    let user = await this.prisma.user.findFirst({
      where: { OR: [{ googleId: identity.googleId }, { email: identity.email }], deletedAt: null },
    });
    await this.ssoPolicy.assertNonSsoLoginAllowed(identity.email, user, 'google', meta);
    if (!user) {
      user = await this.users.create({
        email: identity.email,
        fullName: identity.fullName,
        googleId: identity.googleId,
        avatarUrl: identity.avatarUrl,
        emailVerifiedAt: identity.emailVerified ? new Date() : null,
      });
      if (dto.organizationName) {
        await this.organizations.createWithOwner(dto.organizationName, user.id);
      }
    } else if (!user.googleId) {
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: { googleId: identity.googleId },
      });
    }
    if (!user.isActive) {
      throw new AccountDisabledError();
    }
    if (user.mfaEnabledAt) {
      return this.startMfaChallenge(user, meta, 'google');
    }
    return this.completeLogin(user, meta, 'google');
  }

  // Final step of an SSO login after the identity was verified and provisioned. The app's own TOTP
  // challenge is skipped when the connection trusts the identity provider's MFA.
  async completeSsoLogin(user: User, meta: ClientMeta, method: LoginMethod, skipAppMfa: boolean) {
    if (!user.isActive) {
      throw new AccountDisabledError();
    }
    if (user.mfaEnabledAt && !skipAppMfa) {
      return this.startMfaChallenge(user, meta, method);
    }
    return this.completeLogin(user, meta, method);
  }

  refresh(refreshToken: string, meta: ClientMeta): Promise<TokenPair> {
    return this.tokens.rotate(refreshToken, meta);
  }

  async logout(refreshToken: string): Promise<void> {
    await this.tokens.revokeByToken(refreshToken);
  }

  async logoutEverywhere(userId: string, meta: ClientMeta): Promise<number> {
    const revoked = await this.tokens.revokeAllForUser(userId);
    await this.audit.record({
      actorUserId: userId,
      action: 'auth.logout_all',
      resourceType: 'user',
      resourceId: userId,
      metadata: { revoked },
      ...meta,
    });
    return revoked;
  }

  private async startMfaChallenge(user: User, meta: ClientMeta, firstFactor: string) {
    const mfaToken = await this.verification.issue(user.id, VerificationTokenType.MFA_CHALLENGE);
    await this.audit.record({
      actorUserId: user.id,
      action: 'auth.mfa_challenge_issued',
      resourceType: 'user',
      resourceId: user.id,
      metadata: { firstFactor },
      ...meta,
    });
    return {
      mfaRequired: true as const,
      mfaToken,
      mfaTokenExpiresIn: TOKEN_TTL_MS.MFA_CHALLENGE / 1000,
    };
  }

  private async completeLogin(user: User, meta: ClientMeta, method: LoginMethod) {
    await this.users.touchLogin(user.id);
    const pair = await this.tokens.issuePair(user.id, meta);
    const memberships = await this.organizations.listForUser(user.id);
    await this.audit.record({
      actorUserId: user.id,
      action: 'auth.login',
      resourceType: 'user',
      resourceId: user.id,
      metadata: { method },
      ...meta,
    });
    return { user: this.users.toPublic(user), organizations: memberships, tokens: pair };
  }

  private async registerChallengeFailure(challengeId: string, userId: string, meta: ClientMeta) {
    const key = this.redis.key('auth', 'mfa-attempts', challengeId);
    const attempts = await this.redis.client.incr(key);
    if (attempts === 1) {
      await this.redis.client.expire(key, TOKEN_TTL_MS.MFA_CHALLENGE / 1000);
    }
    if (attempts >= MAX_CHALLENGE_ATTEMPTS) {
      await this.verification.markUsed(challengeId).catch(() => undefined);
    }
    await this.protection.recordFailure(userId, meta, 'bad_mfa_code');
  }
}
