import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ClientInfo, CurrentPrincipal } from '../../common/decorators/current-principal.decorator';
import {
  PlatformAdminOnly,
  SkipOrganizationScope,
} from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { RequestMeta } from '../auth/login-protection.service';
import { AdminOrganizationsService } from './admin-organizations.service';
import { AdminUsersService } from './admin-users.service';
import {
  AdminEvolutionDto,
  AdminOrganizationKindDto,
  AdminOrganizationsQueryDto,
  AdminReasonDto,
  AdminUsersQueryDto,
} from './platform-admin.dto';

@ApiTags('platform-admin')
@ApiBearerAuth()
@SkipOrganizationScope()
@PlatformAdminOnly()
@Controller('v1/admin')
export class PlatformAdminController {
  constructor(
    private readonly organizations: AdminOrganizationsService,
    private readonly users: AdminUsersService,
    private readonly audit: AuditService,
  ) {}

  @Get('organizations')
  @ApiOperation({ summary: 'Search organizations with member counts and plan' })
  listOrganizations(@Query() query: AdminOrganizationsQueryDto) {
    return this.organizations.list(query);
  }

  @Get('organizations/:id')
  getOrganization(@Param('id', ParseUUIDPipe) id: string) {
    return this.organizations.get(id);
  }

  @Post('organizations/:id/suspend')
  @HttpCode(200)
  async suspend(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminReasonDto,
    @CurrentPrincipal() principal: AuthPrincipal,
    @ClientInfo() meta: RequestMeta,
  ) {
    const result = await this.organizations.setActive(id, false);
    await this.record(principal, meta, 'admin.organization_suspended', 'organization', id, {
      reason: dto.reason,
      organizationId: id,
    });
    return result;
  }

  @Post('organizations/:id/reactivate')
  @HttpCode(200)
  async reactivate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminReasonDto,
    @CurrentPrincipal() principal: AuthPrincipal,
    @ClientInfo() meta: RequestMeta,
  ) {
    const result = await this.organizations.setActive(id, true);
    await this.record(principal, meta, 'admin.organization_reactivated', 'organization', id, {
      reason: dto.reason,
      organizationId: id,
    });
    return result;
  }

  @Post('organizations/:id/kind')
  @HttpCode(200)
  @ApiOperation({ summary: 'Convert an organization between STANDARD and AGENCY' })
  async setKind(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminOrganizationKindDto,
    @CurrentPrincipal() principal: AuthPrincipal,
    @ClientInfo() meta: RequestMeta,
  ) {
    const result = await this.organizations.setKind(id, dto.kind);
    await this.record(principal, meta, 'admin.organization_kind_changed', 'organization', id, {
      reason: dto.reason,
      organizationId: id,
      kind: result.kind,
      previous: result.previous,
    });
    return result;
  }

  @Post('organizations/:id/channels/evolution')
  @HttpCode(200)
  @ApiOperation({ summary: 'Allow or forbid the unofficial Evolution adapter for an organization' })
  async setEvolution(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminEvolutionDto,
    @CurrentPrincipal() principal: AuthPrincipal,
    @ClientInfo() meta: RequestMeta,
  ) {
    const result = await this.organizations.setEvolutionEnabled(id, dto.enabled);
    await this.record(principal, meta, 'admin.organization_evolution_changed', 'organization', id, {
      reason: dto.reason,
      organizationId: id,
      enabled: result.evolutionEnabled,
    });
    return result;
  }

  @Get('users')
  listUsers(@Query() query: AdminUsersQueryDto) {
    return this.users.list(query);
  }

  @Post('users/:id/lock')
  @HttpCode(200)
  async lockUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminReasonDto,
    @CurrentPrincipal() principal: AuthPrincipal,
    @ClientInfo() meta: RequestMeta,
  ) {
    const result = await this.users.lock(principal.userId, id);
    await this.record(principal, meta, 'admin.user_locked', 'user', id, { reason: dto.reason });
    return result;
  }

  @Post('users/:id/unlock')
  @HttpCode(200)
  async unlockUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminReasonDto,
    @CurrentPrincipal() principal: AuthPrincipal,
    @ClientInfo() meta: RequestMeta,
  ) {
    const result = await this.users.unlock(id);
    await this.record(principal, meta, 'admin.user_unlocked', 'user', id, { reason: dto.reason });
    return result;
  }

  // Organization actions are filed under the affected organization so its own audit log shows
  // them; user actions are platform level entries.
  private record(
    principal: AuthPrincipal,
    meta: RequestMeta,
    action: string,
    resourceType: string,
    resourceId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const organizationId =
      resourceType === 'organization' ? (metadata.organizationId as string) : null;
    return this.audit.recordFor(principal, {
      organizationId,
      action,
      resourceType,
      resourceId,
      metadata: {
        reason: metadata.reason ?? null,
        platformAdmin: true,
        ...(metadata.kind ? { kind: metadata.kind, previous: metadata.previous } : {}),
        ...(metadata.enabled !== undefined ? { evolutionEnabled: metadata.enabled } : {}),
      },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }
}
