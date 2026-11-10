import { Injectable } from '@nestjs/common';
import { Prisma, User } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotFoundDomainError } from '../../common/errors/domain.errors';

export interface PublicUser {
  id: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  isPlatformAdmin: boolean;
  mfaEnabled: boolean;
  createdAt: Date;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findFirst({ where: { email: email.toLowerCase(), deletedAt: null } });
  }

  findById(id: string): Promise<User | null> {
    return this.prisma.user.findFirst({ where: { id, deletedAt: null } });
  }

  create(data: Omit<Prisma.UserUncheckedCreateInput, 'email'> & { email: string }): Promise<User> {
    return this.prisma.user.create({ data: { ...data, email: data.email.toLowerCase() } });
  }

  // A successful sign in also clears the failed attempt counter used by the lockout policy.
  async touchLogin(id: string): Promise<void> {
    await this.prisma.user.update({
      where: { id },
      data: { lastLoginAt: new Date(), failedLoginCount: 0, lockedUntil: null },
    });
  }

  async getProfile(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: {
        memberships: {
          where: { status: 'ACTIVE', organization: { isActive: true, deletedAt: null } },
          include: {
            organization: { select: { id: true, name: true, slug: true } },
            role: { select: { key: true, name: true } },
          },
        },
      },
    });
    if (!user) {
      throw new NotFoundDomainError('User', id);
    }
    return {
      ...this.toPublic(user),
      organizations: user.memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        slug: m.organization.slug,
        role: m.role.key,
        roleName: m.role.name,
      })),
    };
  }

  async updateProfile(
    id: string,
    data: { fullName?: string; avatarUrl?: string | null },
  ): Promise<PublicUser> {
    const user = await this.prisma.user.update({ where: { id }, data });
    return this.toPublic(user);
  }

  toPublic(user: User): PublicUser {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      avatarUrl: user.avatarUrl,
      emailVerified: Boolean(user.emailVerifiedAt),
      isPlatformAdmin: user.isPlatformAdmin,
      mfaEnabled: Boolean(user.mfaEnabledAt),
      createdAt: user.createdAt,
    };
  }
}
