import { HttpStatus, Injectable } from '@nestjs/common';
import { VerificationToken, VerificationTokenType } from '@prisma/client';
import { HashingService } from '../../infra/crypto/hashing.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DomainError } from '../../common/errors/domain.errors';

export const TOKEN_TTL_MS: Record<VerificationTokenType, number> = {
  EMAIL_VERIFY: 24 * 3600 * 1000,
  PASSWORD_RESET: 3600 * 1000,
  MFA_CHALLENGE: 5 * 60 * 1000,
};

// Random single use tokens, stored only as SHA-256 hashes.
@Injectable()
export class VerificationTokensService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hashing: HashingService,
  ) {}

  // Issuing a new token of a type retires the outstanding ones, so only the latest link works.
  async issue(userId: string, type: VerificationTokenType): Promise<string> {
    const token = this.hashing.randomToken(32);
    const now = new Date();
    await this.prisma.verificationToken.updateMany({
      where: { userId, type, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    await this.prisma.verificationToken.create({
      data: {
        userId,
        type,
        tokenHash: this.hashing.sha256(token),
        expiresAt: new Date(now.getTime() + TOKEN_TTL_MS[type]),
      },
    });
    return token;
  }

  // Validates without consuming, for flows that consume only after a second check succeeds.
  async peek(token: string, type: VerificationTokenType): Promise<VerificationToken> {
    const record = await this.prisma.verificationToken.findUnique({
      where: { tokenHash: this.hashing.sha256(token) },
    });
    if (!record || record.type !== type || record.usedAt || record.expiresAt < new Date()) {
      throw new DomainError('TOKEN_INVALID', 'Token is invalid or expired', HttpStatus.BAD_REQUEST);
    }
    return record;
  }

  async consume(token: string, type: VerificationTokenType): Promise<VerificationToken> {
    const record = await this.peek(token, type);
    await this.markUsed(record.id);
    return record;
  }

  // The conditional update makes concurrent use of one token fail for all but one caller.
  async markUsed(id: string): Promise<void> {
    const result = await this.prisma.verificationToken.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (result.count === 0) {
      throw new DomainError('TOKEN_INVALID', 'Token is invalid or expired', HttpStatus.BAD_REQUEST);
    }
  }
}
