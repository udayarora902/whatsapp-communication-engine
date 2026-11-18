import { Injectable } from '@nestjs/common';
import { Prisma, User } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { AccountDisabledError } from '../../auth/auth.errors';
import { RequestMeta } from '../../auth/login-protection.service';
import { PrincipalService } from '../../auth/principal.service';
import { MembersService } from '../../organizations/members.service';
import { UsersService } from '../../users/users.service';
import { ssoErrors } from '../sso.errors';
import { VerifiedSsoIdentity } from './sso-identity';

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

// Maps a verified IdP identity to a WhatsApp Communication Engine user and membership. Identities are keyed by
// connection and subject; an existing account with the same email is linked, which is safe
// because only verified domains reach this point. Every step tolerates concurrent logins.
@Injectable()
export class SsoProvisioningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly members: MembersService,
    private readonly principals: PrincipalService,
    private readonly audit: AuditService,
  ) {}

  async provision(identity: VerifiedSsoIdentity, meta: RequestMeta): Promise<User> {
    const { connection } = identity;
    const linked = await this.prisma.userIdentity.findUnique({
      where: { connectionId_subject: { connectionId: connection.id, subject: identity.subject } },
      include: { user: true },
    });
    let user = linked && !linked.user.deletedAt ? linked.user : null;
    if (!user) {
      user = await this.findOrCreateUser(identity, meta);
    }
    if (user.isPlatformAdmin) {
      throw ssoErrors.platformAdmin();
    }
    if (!user.isActive) {
      throw new AccountDisabledError();
    }
    await this.prisma.userIdentity.upsert({
      where: { connectionId_subject: { connectionId: connection.id, subject: identity.subject } },
      create: {
        userId: user.id,
        connectionId: connection.id,
        subject: identity.subject,
        email: identity.email,
        lastLoginAt: new Date(),
      },
      update: { email: identity.email, lastLoginAt: new Date() },
    });
    if (!linked) {
      await this.record(identity, user.id, 'sso.identity_linked', meta);
    }
    await this.ensureMembership(identity, user.id, meta);
    return user;
  }

  private async findOrCreateUser(identity: VerifiedSsoIdentity, meta: RequestMeta) {
    const existing = await this.users.findByEmail(identity.email);
    if (existing) {
      return existing;
    }
    if (!identity.connection.autoProvision) {
      throw ssoErrors.notProvisioned();
    }
    try {
      const user = await this.users.create({
        email: identity.email,
        fullName: identity.fullName ?? identity.email,
        emailVerifiedAt: new Date(),
      });
      await this.record(identity, user.id, 'sso.user_provisioned', meta);
      return user;
    } catch (error) {
      const raced = isUniqueViolation(error) ? await this.users.findByEmail(identity.email) : null;
      if (!raced) {
        throw error;
      }
      return raced;
    }
  }

  private async ensureMembership(identity: VerifiedSsoIdentity, userId: string, meta: RequestMeta) {
    const organizationId = identity.connection.organizationId;
    const member = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { id: true },
    });
    if (member) {
      return;
    }
    if (!identity.connection.autoProvision) {
      throw ssoErrors.notProvisioned();
    }
    const role =
      (await this.prisma.role.findUnique({
        where: {
          organizationId_key: { organizationId, key: identity.connection.defaultRoleKey },
        },
      })) ??
      (await this.prisma.role.findUnique({
        where: { organizationId_key: { organizationId, key: 'read_only' } },
      }));
    if (!role || role.key === 'owner') {
      throw ssoErrors.notProvisioned();
    }
    await this.members.assertSeatAvailable(organizationId);
    try {
      await this.prisma.organizationMember.create({
        data: { organizationId, userId, roleId: role.id },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) {
        throw error;
      }
      return;
    }
    await this.principals.invalidateMembership(userId, organizationId);
    await this.record(identity, userId, 'sso.member_provisioned', meta, { roleKey: role.key });
  }

  private record(
    identity: VerifiedSsoIdentity,
    userId: string,
    action: string,
    meta: RequestMeta,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    return this.audit.record({
      organizationId: identity.connection.organizationId,
      actorUserId: userId,
      action,
      resourceType: 'sso_connection',
      resourceId: identity.connection.id,
      metadata: { protocol: identity.protocol, ...extra },
      ...meta,
    });
  }
}
