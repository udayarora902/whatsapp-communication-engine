import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import { HashingService } from '../../infra/crypto/hashing.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AccessTokenPayload, RefreshTokenPayload } from '../../common/types/auth-principal';
import { DomainError } from '../../common/errors/domain.errors';
import { UserSecurityStateService } from './user-security-state.service';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  accessExpiresIn: number;
  refreshExpiresIn: number;
}

// sid is the refresh family the access token belongs to; ims is the issue time in milliseconds,
// because the standard iat claim only has second precision.
export interface VerifiedAccessToken extends AccessTokenPayload {
  sid?: string;
  ims?: number;
  iat?: number;
}

export interface ClientMetaLike {
  userAgent?: string;
  ipAddress?: string;
}

@Injectable()
export class TokenService {
  private readonly accessSecret: string;
  private readonly refreshSecret: string;
  private readonly accessTtl: number;
  private readonly refreshTtl: number;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly hashing: HashingService,
    private readonly userState: UserSecurityStateService,
    config: ConfigService,
  ) {
    this.accessSecret = config.getOrThrow<string>('auth.accessSecret');
    this.refreshSecret = config.getOrThrow<string>('auth.refreshSecret');
    this.accessTtl = config.get<number>('auth.accessTtlSeconds') ?? 900;
    this.refreshTtl = config.get<number>('auth.refreshTtlSeconds') ?? 2592000;
  }

  async issuePair(userId: string, meta: ClientMetaLike, familyId?: string): Promise<TokenPair> {
    const family = familyId ?? randomUUID();
    const refreshPayload: RefreshTokenPayload = {
      sub: userId,
      jti: randomUUID(),
      familyId: family,
      type: 'refresh',
    };
    const refreshToken = await this.jwt.signAsync(refreshPayload, {
      secret: this.refreshSecret,
      expiresIn: this.refreshTtl,
    });
    await this.prisma.refreshSession.create({
      data: {
        userId,
        familyId: family,
        tokenHash: this.hashing.sha256(refreshToken),
        userAgent: meta.userAgent?.slice(0, 255),
        ipAddress: meta.ipAddress?.slice(0, 64),
        expiresAt: new Date(Date.now() + this.refreshTtl * 1000),
      },
    });
    const accessPayload: VerifiedAccessToken = {
      sub: userId,
      jti: randomUUID(),
      type: 'access',
      sid: family,
      ims: Date.now(),
    };
    const accessToken = await this.jwt.signAsync(accessPayload, {
      secret: this.accessSecret,
      expiresIn: this.accessTtl,
    });
    return {
      accessToken,
      refreshToken,
      accessExpiresIn: this.accessTtl,
      refreshExpiresIn: this.refreshTtl,
    };
  }

  async rotate(refreshToken: string, meta: ClientMetaLike): Promise<TokenPair> {
    let payload: RefreshTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<RefreshTokenPayload>(refreshToken, {
        secret: this.refreshSecret,
      });
    } catch {
      throw this.invalidRefresh('Refresh token is invalid or expired');
    }
    const session = await this.prisma.refreshSession.findUnique({
      where: { tokenHash: this.hashing.sha256(refreshToken) },
    });
    if (!session || session.userId !== payload.sub) {
      throw this.invalidRefresh('Refresh token is invalid');
    }
    if (session.revokedAt || session.expiresAt < new Date()) {
      await this.revokeFamily(session.familyId);
      throw new DomainError(
        'REFRESH_TOKEN_REUSED',
        'Refresh token reuse detected, all sessions revoked',
        HttpStatus.UNAUTHORIZED,
      );
    }
    // Claiming the old session first means two concurrent refreshes cannot both succeed.
    const claimed = await this.prisma.refreshSession.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (claimed.count === 0) {
      await this.revokeFamily(session.familyId);
      throw this.invalidRefresh('Refresh token was already used');
    }
    return this.issuePair(payload.sub, meta, session.familyId);
  }

  async revokeByToken(refreshToken: string): Promise<void> {
    const session = await this.prisma.refreshSession.findUnique({
      where: { tokenHash: this.hashing.sha256(refreshToken) },
      select: { familyId: true },
    });
    if (session) {
      await this.revokeFamily(session.familyId);
    }
  }

  async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.userState.markFamiliesRevoked([familyId]);
  }

  async revokeAllForUser(userId: string): Promise<number> {
    const active = await this.prisma.refreshSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { familyId: true },
      distinct: ['familyId'],
      take: 500,
    });
    const result = await this.prisma.refreshSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.userState.markFamiliesRevoked(active.map((s) => s.familyId));
    return result.count;
  }

  // Verifies the signature, then rejects tokens that predate a password change or belong to a
  // revoked session. Both checks are cached or O(1) in Redis.
  async verifyAccess(token: string): Promise<VerifiedAccessToken> {
    const payload = await this.jwt.verifyAsync<VerifiedAccessToken>(token, {
      secret: this.accessSecret,
    });
    if (payload.type !== 'access') {
      throw this.revoked();
    }
    const snapshot = await this.userState.get(payload.sub);
    if (snapshot?.passwordChangedAtMs) {
      const issuedMs = payload.ims ?? (payload.iat ?? 0) * 1000;
      if (issuedMs < snapshot.passwordChangedAtMs) {
        throw this.revoked();
      }
    }
    if (payload.sid && (await this.userState.isFamilyRevoked(payload.sid))) {
      throw this.revoked();
    }
    return payload;
  }

  // Reads claims without verifying, for handlers that already passed AuthGuard.
  decodeAccess(token: string): VerifiedAccessToken | null {
    const decoded: unknown = this.jwt.decode(token);
    return decoded && typeof decoded === 'object' ? (decoded as VerifiedAccessToken) : null;
  }

  private invalidRefresh(message: string): DomainError {
    return new DomainError('INVALID_REFRESH_TOKEN', message, HttpStatus.UNAUTHORIZED);
  }

  private revoked(): DomainError {
    return new DomainError(
      'TOKEN_REVOKED',
      'Access token has been revoked',
      HttpStatus.UNAUTHORIZED,
    );
  }
}
