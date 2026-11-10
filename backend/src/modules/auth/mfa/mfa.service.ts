import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User } from '@prisma/client';
import { EncryptionService } from '../../../infra/crypto/encryption.service';
import { HashingService } from '../../../infra/crypto/hashing.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { RedisService } from '../../../infra/redis/redis.service';
import { NotFoundDomainError } from '../../../common/errors/domain.errors';
import { AuditService } from '../../audit/audit.service';
import { InvalidCredentialsError, MfaCodeInvalidError, MfaStateError } from '../auth.errors';
import { RequestMeta } from '../login-protection.service';
import { UserSecurityStateService } from '../user-security-state.service';
import { generateRecoveryCodes, hashRecoveryCode } from './recovery-codes';
import { buildOtpauthUri, generateTotpSecret, verifyTotp } from './totp';

export type SecondFactorMethod = 'totp' | 'recovery';

export interface SecondFactorInput {
  code?: string;
  recoveryCode?: string;
}

// Accepts a step only if it is newer than the last accepted one, atomically, so a code cannot be
// replayed within its validity window even across API replicas.
const CLAIM_STEP_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '-1')
local step = tonumber(ARGV[1])
if step <= current then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[2]))
return 1`;
const STEP_TTL_SECONDS = 300;

@Injectable()
export class MfaService {
  private readonly issuer: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly hashing: HashingService,
    private readonly redis: RedisService,
    private readonly userState: UserSecurityStateService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.issuer = config.get<string>('security.mfaIssuer') ?? 'WhatsApp Communication Engine';
  }

  async status(userId: string) {
    const user = await this.requireUser(userId);
    return {
      enabled: Boolean(user.mfaEnabledAt),
      enabledAt: user.mfaEnabledAt,
      pendingSetup: Boolean(user.mfaSecretCiphertext) && !user.mfaEnabledAt,
      recoveryCodesRemaining: user.mfaEnabledAt ? user.mfaRecoveryCodeHashes.length : 0,
    };
  }

  async setup(userId: string, meta: RequestMeta) {
    const user = await this.requireUser(userId);
    if (user.mfaEnabledAt) {
      throw new MfaStateError(
        'MFA_ALREADY_ENABLED',
        'Multi-factor authentication is already enabled',
      );
    }
    const secret = generateTotpSecret();
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaSecretCiphertext: this.encryption.encrypt(secret).ciphertext },
    });
    await this.record(userId, 'auth.mfa_setup_started', meta);
    return { secret, otpauthUrl: buildOtpauthUri(this.issuer, user.email, secret) };
  }

  async enable(userId: string, code: string, meta: RequestMeta) {
    const user = await this.requireUser(userId);
    if (user.mfaEnabledAt) {
      throw new MfaStateError(
        'MFA_ALREADY_ENABLED',
        'Multi-factor authentication is already enabled',
      );
    }
    if (!user.mfaSecretCiphertext) {
      throw new MfaStateError('MFA_SETUP_REQUIRED', 'Start MFA setup before enabling it');
    }
    if (!(await this.verifyTotpCode(user.id, user.mfaSecretCiphertext, code))) {
      throw new MfaCodeInvalidError();
    }
    const recoveryCodes = generateRecoveryCodes();
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        mfaEnabledAt: new Date(),
        mfaRecoveryCodeHashes: recoveryCodes.map(hashRecoveryCode),
      },
    });
    await this.userState.invalidate(userId);
    await this.record(userId, 'auth.mfa_enabled', meta);
    return { enabled: true, recoveryCodes };
  }

  async disable(
    userId: string,
    input: SecondFactorInput & { password?: string },
    meta: RequestMeta,
  ) {
    const user = await this.requireEnabled(userId);
    if (user.passwordHash) {
      const ok =
        input.password && (await this.hashing.verifyPassword(user.passwordHash, input.password));
      if (!ok) {
        throw new InvalidCredentialsError('Password is incorrect');
      }
    }
    if (!(await this.verifySecondFactor(user, input))) {
      throw new MfaCodeInvalidError();
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaEnabledAt: null, mfaSecretCiphertext: null, mfaRecoveryCodeHashes: [] },
    });
    await this.redis.del(this.stepKey(userId));
    await this.userState.invalidate(userId);
    await this.record(userId, 'auth.mfa_disabled', meta);
  }

  async regenerateRecoveryCodes(userId: string, code: string, meta: RequestMeta) {
    const user = await this.requireEnabled(userId);
    if (
      !user.mfaSecretCiphertext ||
      !(await this.verifyTotpCode(user.id, user.mfaSecretCiphertext, code))
    ) {
      throw new MfaCodeInvalidError();
    }
    const recoveryCodes = generateRecoveryCodes();
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaRecoveryCodeHashes: recoveryCodes.map(hashRecoveryCode) },
    });
    await this.record(userId, 'auth.mfa_recovery_codes_regenerated', meta);
    return { recoveryCodes };
  }

  // Returns the factor that succeeded, or null. A TOTP code takes precedence when both are sent.
  async verifySecondFactor(
    user: User,
    input: SecondFactorInput,
  ): Promise<SecondFactorMethod | null> {
    if (!user.mfaEnabledAt || !user.mfaSecretCiphertext) {
      return null;
    }
    if (input.code) {
      return (await this.verifyTotpCode(user.id, user.mfaSecretCiphertext, input.code))
        ? 'totp'
        : null;
    }
    if (input.recoveryCode) {
      return (await this.consumeRecoveryCode(user.id, input.recoveryCode)) ? 'recovery' : null;
    }
    return null;
  }

  private async verifyTotpCode(userId: string, ciphertext: string, code: string): Promise<boolean> {
    const step = verifyTotp(this.encryption.decrypt(ciphertext), code.trim());
    if (step === null) {
      return false;
    }
    const claimed = await this.redis.client.eval(
      CLAIM_STEP_SCRIPT,
      1,
      this.stepKey(userId),
      String(step),
      String(STEP_TTL_SECONDS),
    );
    return claimed === 1;
  }

  // array_remove in one statement keeps concurrent use of two different codes from resurrecting
  // either of them, which a read then write of the array would allow.
  private async consumeRecoveryCode(userId: string, code: string): Promise<boolean> {
    const hash = hashRecoveryCode(code);
    const updated = await this.prisma.$executeRaw`
      UPDATE "users"
      SET "mfaRecoveryCodeHashes" = array_remove("mfaRecoveryCodeHashes", ${hash})
      WHERE "id" = ${userId}::uuid AND ${hash} = ANY("mfaRecoveryCodeHashes")`;
    return updated === 1;
  }

  private stepKey(userId: string): string {
    return this.redis.key('auth', 'mfa-step', userId);
  }

  private async requireUser(userId: string): Promise<User> {
    const user = await this.prisma.user.findFirst({ where: { id: userId, deletedAt: null } });
    if (!user) {
      throw new NotFoundDomainError('User', userId);
    }
    return user;
  }

  private async requireEnabled(userId: string): Promise<User> {
    const user = await this.requireUser(userId);
    if (!user.mfaEnabledAt) {
      throw new MfaStateError('MFA_NOT_ENABLED', 'Multi-factor authentication is not enabled');
    }
    return user;
  }

  private record(userId: string, action: string, meta: RequestMeta): Promise<void> {
    return this.audit.record({
      actorUserId: userId,
      action,
      resourceType: 'user',
      resourceId: userId,
      ...meta,
    });
  }
}
