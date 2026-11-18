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
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
  CurrentUserId,
} from '../../common/decorators/current-principal.decorator';
import {
  RequirePermissions,
  SkipOrganizationScope,
} from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { AuthorizationService } from '../rbac/authorization.service';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import {
  AcceptInvitationDto,
  CreateOrganizationDto,
  UpdateOrganizationDto,
} from './dto/organizations.dto';
import { MembersService } from './members.service';
import { OrganizationsService } from './organizations.service';

@ApiTags('organizations')
@ApiBearerAuth()
@Controller('v1/organizations')
export class OrganizationsController {
  constructor(
    private readonly organizations: OrganizationsService,
    private readonly members: MembersService,
    private readonly audit: AuditService,
    private readonly authorization: AuthorizationService,
  ) {}

  @SkipOrganizationScope()
  @Get()
  listMine(@CurrentUserId() userId: string) {
    return this.organizations.listForUser(userId);
  }

  @SkipOrganizationScope()
  @Post()
  async create(@CurrentUserId() userId: string, @Body() dto: CreateOrganizationDto) {
    const organization = await this.organizations.createWithOwner(dto.name, userId, dto);
    await this.audit.record({
      organizationId: organization.id,
      actorUserId: userId,
      action: 'organization.created',
      resourceType: 'organization',
      resourceId: organization.id,
    });
    return organization;
  }

  @SkipOrganizationScope()
  @Post('invitations/accept')
  @HttpCode(200)
  accept(@CurrentUserId() userId: string, @Body() dto: AcceptInvitationDto) {
    return this.members.accept(dto.token, userId);
  }

  @Get(':organizationId')
  @RequirePermissions(PERMISSIONS.ORG_READ)
  get(@Param('organizationId', ParseUUIDPipe) organizationId: string) {
    return this.organizations.getById(organizationId);
  }

  @Patch(':organizationId')
  @RequirePermissions(PERMISSIONS.ORG_UPDATE)
  async update(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: UpdateOrganizationDto,
  ) {
    const touchesSecurity = Boolean(dto.settings && 'security' in dto.settings);
    if (touchesSecurity && dto.settings) {
      this.authorization.assert(principal, PERMISSIONS.ORG_SECURITY_MANAGE);
      await this.organizations.assertCanApplySecuritySettings(principal.userId, dto.settings);
    }
    const before = touchesSecurity
      ? await this.organizations.readSecuritySettings(organizationId)
      : null;
    const updated = await this.organizations.update(organizationId, dto, {
      isPlatformAdmin: principal.isPlatformAdmin,
    });
    await this.audit.recordFor(principal, {
      action: 'organization.updated',
      resourceType: 'organization',
      resourceId: organizationId,
      metadata: { fields: Object.keys(dto) },
    });
    if (before) {
      const after = await this.organizations.readSecuritySettings(organizationId);
      await this.audit.recordFor(principal, {
        action: 'organization.security_updated',
        resourceType: 'organization',
        resourceId: organizationId,
        metadata: { before, after },
      });
    }
    return updated;
  }

  @Delete(':organizationId')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.ORG_DELETE)
  async remove(
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
  ): Promise<void> {
    await this.organizations.softDelete(organizationId);
    await this.audit.recordFor(principal, {
      action: 'organization.deleted',
      resourceType: 'organization',
      resourceId: organizationId,
    });
  }

  @Get(':organizationId/current')
  @RequirePermissions(PERMISSIONS.ORG_READ)
  current(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
  ) {
    return { organizationId, role: principal.roleKey, permissions: principal.permissions };
  }
}
