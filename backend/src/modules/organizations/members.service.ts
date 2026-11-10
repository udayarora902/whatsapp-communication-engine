import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InvitationStatus, Prisma } from '@prisma/client';
import { HashingService } from '../../infra/crypto/hashing.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  DomainError,
  ForbiddenDomainError,
  NotFoundDomainError,
} from '../../common/errors/domain.errors';
import { PaginationQueryDto, paginate } from '../../common/dto/pagination.dto';
import { PrincipalService } from '../auth/principal.service';
import { BillingService } from '../billing/billing.service';
import { NotificationsService } from '../notifications/notifications.service';
import { InviteMemberDto, UpdateMemberDto } from './dto/organizations.dto';
import { RolesService } from './roles.service';

const INVITE_TTL_DAYS = 7;
const INVITE_TTL_MS = INVITE_TTL_DAYS * 24 * 3600 * 1000;

@Injectable()
export class MembersService {
  private readonly logger = new Logger(MembersService.name);
  private readonly frontendUrl: string;
  private readonly exposeDevTokens: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly hashing: HashingService,
    private readonly roles: RolesService,
    private readonly principals: PrincipalService,
    private readonly billing: BillingService,
    private readonly notifications: NotificationsService,
    config: ConfigService,
  ) {
    this.frontendUrl = (config.get<string>('security.frontendUrl') ?? '').replace(/\/+$/, '');
    this.exposeDevTokens = config.get<boolean>('security.exposeDevTokens') === true;
  }

  // Plan limits count active members. Suspended members do not occupy a seat.
  async assertSeatAvailable(organizationId: string, excludeUserId?: string): Promise<void> {
    const active = await this.prisma.organizationMember.count({
      where: {
        organizationId,
        status: 'ACTIVE',
        ...(excludeUserId ? { userId: { not: excludeUserId } } : {}),
      },
    });
    await this.billing.assertEntityLimit(organizationId, 'members', active);
  }

  async list(organizationId: string, query: PaginationQueryDto) {
    const where: Prisma.OrganizationMemberWhereInput = { organizationId };
    const [items, total] = await Promise.all([
      this.prisma.organizationMember.findMany({
        where,
        skip: query.skip,
        take: query.pageSize,
        orderBy: { joinedAt: 'asc' },
        include: {
          user: {
            select: { id: true, email: true, fullName: true, avatarUrl: true, lastLoginAt: true },
          },
          role: { select: { id: true, key: true, name: true } },
        },
      }),
      this.prisma.organizationMember.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async invite(organizationId: string, invitedById: string, dto: InviteMemberDto) {
    const role = await this.roles.resolve(organizationId, dto.role);
    const existingUser = await this.prisma.user.findFirst({
      where: { email: dto.email.toLowerCase() },
    });
    if (existingUser) {
      const member = await this.prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId: existingUser.id } },
      });
      if (member) {
        throw new DomainError(
          'ALREADY_MEMBER',
          'User is already a member of this organization',
          HttpStatus.CONFLICT,
        );
      }
    }
    await this.assertSeatAvailable(organizationId);
    await this.prisma.invitation.updateMany({
      where: { organizationId, email: dto.email.toLowerCase(), status: InvitationStatus.PENDING },
      data: { status: InvitationStatus.REVOKED },
    });
    const token = this.hashing.randomToken(32);
    const invitation = await this.prisma.invitation.create({
      data: {
        organizationId,
        email: dto.email.toLowerCase(),
        roleId: role.id,
        invitedById,
        tokenHash: this.hashing.sha256(token),
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      },
    });
    await this.sendInvitationEmail(organizationId, invitedById, invitation.email, role.name, token);
    return {
      invitation: { id: invitation.id, email: invitation.email, expiresAt: invitation.expiresAt },
      ...(this.exposeDevTokens ? { token } : {}),
    };
  }

  private async sendInvitationEmail(
    organizationId: string,
    invitedById: string,
    email: string,
    roleName: string,
    token: string,
  ): Promise<void> {
    try {
      const [organization, inviter] = await Promise.all([
        this.prisma.organization.findUnique({
          where: { id: organizationId },
          select: { name: true },
        }),
        this.prisma.user.findUnique({ where: { id: invitedById }, select: { fullName: true } }),
      ]);
      await this.notifications.sendTransactionalEmail(
        email,
        'invitation',
        {
          organizationName: organization?.name,
          inviterName: inviter?.fullName,
          roleName,
          acceptUrl: `${this.frontendUrl}/invitations/accept?token=${encodeURIComponent(token)}`,
          expiresInDays: INVITE_TTL_DAYS,
        },
        { organizationId },
      );
    } catch (error) {
      // The invitation stays valid; an administrator can re-send it by inviting again.
      this.logger.error(`Could not enqueue invitation email: ${(error as Error).message}`);
    }
  }

  async listInvitations(organizationId: string) {
    return this.prisma.invitation.findMany({
      where: { organizationId, status: InvitationStatus.PENDING, expiresAt: { gt: new Date() } },
      include: { role: { select: { key: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeInvitation(organizationId: string, invitationId: string): Promise<void> {
    const result = await this.prisma.invitation.updateMany({
      where: { id: invitationId, organizationId, status: InvitationStatus.PENDING },
      data: { status: InvitationStatus.REVOKED },
    });
    if (result.count === 0) {
      throw new NotFoundDomainError('Invitation', invitationId);
    }
  }

  async accept(token: string, userId: string) {
    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash: this.hashing.sha256(token) },
    });
    if (
      !invitation ||
      invitation.status !== InvitationStatus.PENDING ||
      invitation.expiresAt < new Date()
    ) {
      throw new DomainError(
        'INVITATION_INVALID',
        'Invitation is invalid or expired',
        HttpStatus.BAD_REQUEST,
      );
    }
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.email !== invitation.email) {
      throw new ForbiddenDomainError('This invitation was issued to a different email address');
    }
    await this.assertSeatAvailable(invitation.organizationId, userId);
    const member = await this.prisma.runInTransaction(async (tx) => {
      const created = await tx.organizationMember.upsert({
        where: { organizationId_userId: { organizationId: invitation.organizationId, userId } },
        update: { roleId: invitation.roleId, status: 'ACTIVE' },
        create: { organizationId: invitation.organizationId, userId, roleId: invitation.roleId },
      });
      await tx.invitation.update({
        where: { id: invitation.id },
        data: { status: InvitationStatus.ACCEPTED, acceptedAt: new Date() },
      });
      return created;
    });
    await this.principals.invalidateMembership(userId, invitation.organizationId);
    return member;
  }

  async update(
    organizationId: string,
    memberId: string,
    dto: UpdateMemberDto,
    actorUserId: string,
  ) {
    const member = await this.requireMember(organizationId, memberId);
    const data: Prisma.OrganizationMemberUpdateInput = {
      status: dto.status,
      availability: dto.availability,
    };
    if (dto.role) {
      const role = await this.roles.resolve(organizationId, dto.role);
      await this.guardLastOwner(organizationId, member.id, member.roleId, role.id);
      data.role = { connect: { id: role.id } };
    }
    if (dto.status === 'SUSPENDED' && member.userId === actorUserId) {
      throw new ForbiddenDomainError('You cannot suspend your own membership');
    }
    const updated = await this.prisma.organizationMember.update({
      where: { id: memberId },
      data,
      include: { role: true },
    });
    await this.principals.invalidateMembership(member.userId, organizationId);
    return updated;
  }

  async remove(organizationId: string, memberId: string, actorUserId: string): Promise<void> {
    const member = await this.requireMember(organizationId, memberId);
    if (member.userId === actorUserId) {
      throw new ForbiddenDomainError('You cannot remove yourself; transfer ownership first');
    }
    await this.guardLastOwner(organizationId, member.id, member.roleId, null);
    await this.prisma.organizationMember.delete({ where: { id: memberId } });
    await this.principals.invalidateMembership(member.userId, organizationId);
  }

  private async requireMember(organizationId: string, memberId: string) {
    const member = await this.prisma.organizationMember.findFirst({
      where: { id: memberId, organizationId },
    });
    if (!member) {
      throw new NotFoundDomainError('Member', memberId);
    }
    return member;
  }

  private async guardLastOwner(
    organizationId: string,
    memberId: string,
    currentRoleId: string,
    nextRoleId: string | null,
  ) {
    const ownerRole = await this.prisma.role.findUnique({
      where: { organizationId_key: { organizationId, key: 'owner' } },
    });
    if (!ownerRole || currentRoleId !== ownerRole.id || nextRoleId === ownerRole.id) {
      return;
    }
    const owners = await this.prisma.organizationMember.count({
      where: { organizationId, roleId: ownerRole.id, status: 'ACTIVE', id: { not: memberId } },
    });
    if (owners === 0) {
      throw new DomainError(
        'LAST_OWNER',
        'An organization must keep at least one owner',
        HttpStatus.CONFLICT,
      );
    }
  }
}
