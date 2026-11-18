import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { assertAgencyCanGrant } from './agency/agency-grants';
import { AuditService } from '../audit/audit.service';
import { ALL_PERMISSIONS, PERMISSION_GROUPS, PERMISSIONS } from '../rbac/permissions.catalog';
import { CreateRoleDto, UpdateRoleDto } from './dto/organizations.dto';
import { RolesService } from './roles.service';

@ApiTags('roles')
@ApiBearerAuth()
@Controller('v1/roles')
export class RolesController {
  constructor(
    private readonly roles: RolesService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.MEMBERS_READ)
  list(@CurrentOrganizationId() organizationId: string) {
    return this.roles.list(organizationId);
  }

  @Get('permissions')
  @RequirePermissions(PERMISSIONS.MEMBERS_READ)
  permissions() {
    return { all: ALL_PERMISSIONS, groups: PERMISSION_GROUPS };
  }

  @Post()
  @RequirePermissions(PERMISSIONS.ROLES_MANAGE)
  async create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateRoleDto,
  ) {
    assertAgencyCanGrant(principal, dto.permissions);
    const role = await this.roles.create(organizationId, dto);
    await this.audit.recordFor(principal, {
      action: 'role.created',
      resourceType: 'role',
      resourceId: role.id,
      metadata: { key: dto.key },
    });
    return role;
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.ROLES_MANAGE)
  async update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id') id: string,
    @Body() dto: UpdateRoleDto,
  ) {
    assertAgencyCanGrant(principal, dto.permissions ?? []);
    const role = await this.roles.update(organizationId, id, dto);
    await this.audit.recordFor(principal, {
      action: 'role.updated',
      resourceType: 'role',
      resourceId: role.id,
      metadata: { ...dto },
    });
    return role;
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.ROLES_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id') id: string,
  ): Promise<void> {
    await this.roles.remove(organizationId, id);
    await this.audit.recordFor(principal, {
      action: 'role.deleted',
      resourceType: 'role',
      resourceId: id,
    });
  }
}
