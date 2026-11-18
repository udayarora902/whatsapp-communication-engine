import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { ForbiddenDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { InviteMemberDto, UpdateMemberDto } from './dto/organizations.dto';
import { assertAgencyCanGrant } from './agency/agency-grants';
import { MembersService } from './members.service';
import { RolesService } from './roles.service';

@ApiTags('members')
@ApiBearerAuth()
@Controller('v1/members')
export class MembersController {
  constructor(
    private readonly members: MembersService,
    private readonly roles: RolesService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.MEMBERS_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: PaginationQueryDto) {
    return this.members.list(organizationId, query);
  }

  @Post('invitations')
  @RequirePermissions(PERMISSIONS.MEMBERS_MANAGE)
  async invite(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: InviteMemberDto,
  ) {
    await this.assertGrantable(organizationId, principal, dto.role);
    const result = await this.members.invite(organizationId, principal.userId as string, dto);
    await this.audit.recordFor(principal, {
      action: 'member.invited',
      resourceType: 'invitation',
      resourceId: result.invitation.id,
      metadata: { email: dto.email, role: dto.role },
    });
    return result;
  }

  @Get('invitations')
  @RequirePermissions(PERMISSIONS.MEMBERS_READ)
  listInvitations(@CurrentOrganizationId() organizationId: string) {
    return this.members.listInvitations(organizationId);
  }

  @Delete('invitations/:id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.MEMBERS_MANAGE)
  async revokeInvitation(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.members.revokeInvitation(organizationId, id);
  }

  @Patch(':memberId')
  @RequirePermissions(PERMISSIONS.MEMBERS_MANAGE)
  async update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Body() dto: UpdateMemberDto,
  ) {
    await this.assertGrantable(organizationId, principal, dto.role);
    const updated = await this.members.update(
      organizationId,
      memberId,
      dto,
      principal.userId as string,
    );
    await this.audit.recordFor(principal, {
      action: 'member.updated',
      resourceType: 'member',
      resourceId: memberId,
      metadata: { ...dto },
    });
    return updated;
  }

  @Patch('me/availability')
  @RequirePermissions(PERMISSIONS.ORG_READ)
  setAvailability(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: UpdateMemberDto,
  ) {
    // Agency and platform administrator principals have no membership row to update.
    if (!principal.memberId) {
      throw new ForbiddenDomainError('Only members of this organization have an availability');
    }
    return this.members.update(
      organizationId,
      principal.memberId as string,
      { availability: dto.availability },
      principal.userId as string,
    );
  }

  @Delete(':memberId')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.MEMBERS_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('memberId', ParseUUIDPipe) memberId: string,
  ): Promise<void> {
    await this.members.remove(organizationId, memberId, principal.userId as string);
    await this.audit.recordFor(principal, {
      action: 'member.removed',
      resourceType: 'member',
      resourceId: memberId,
    });
  }

  private async assertGrantable(
    organizationId: string,
    principal: AuthPrincipal,
    roleRef: string | undefined,
  ): Promise<void> {
    if (roleRef) {
      const role = await this.roles.resolve(organizationId, roleRef);
      assertAgencyCanGrant(principal, role.permissions);
    }
  }
}
