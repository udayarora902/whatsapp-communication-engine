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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  ClientInfo,
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { AuditService } from '../../audit/audit.service';
import { RequestMeta } from '../../auth/login-protection.service';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { CreateSsoConnectionDto, UpdateSsoConnectionDto } from '../dto/sso-connections.dto';
import { DomainVerificationService } from './domain-verification.service';
import { SsoConnectionsService } from './sso-connections.service';

@ApiTags('sso')
@ApiBearerAuth()
@RequirePermissions(PERMISSIONS.SSO_MANAGE)
@Controller('v1/sso/connections')
export class SsoConnectionsController {
  constructor(
    private readonly connections: SsoConnectionsService,
    private readonly verification: DomainVerificationService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list(@CurrentOrganizationId() organizationId: string) {
    return this.connections.list(organizationId);
  }

  @Post()
  @ApiOperation({ summary: 'Create an OIDC or SAML connection; secrets are stored encrypted' })
  async create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateSsoConnectionDto,
    @ClientInfo() meta: RequestMeta,
  ) {
    const view = await this.connections.create(organizationId, dto);
    await this.record(principal, meta, 'sso.connection_created', view.id, {
      protocol: view.protocol,
      domains: view.domains.map((d) => d.domain),
    });
    return view;
  }

  @Get(':id')
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.connections.get(organizationId, id);
  }

  @Patch(':id')
  async update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSsoConnectionDto,
    @ClientInfo() meta: RequestMeta,
  ) {
    const view = await this.connections.update(organizationId, id, dto);
    await this.record(principal, meta, 'sso.connection_updated', id, {
      fields: Object.keys(dto),
      enforced: view.enforced,
      isActive: view.isActive,
    });
    return view;
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @ClientInfo() meta: RequestMeta,
  ): Promise<void> {
    await this.connections.remove(organizationId, id);
    await this.record(principal, meta, 'sso.connection_deleted', id, {});
  }

  @Post(':id/domains/:domain/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Check the whatsapp-communication-engine-verification TXT record of a domain' })
  async verifyDomain(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('domain') domain: string,
    @ClientInfo() meta: RequestMeta,
  ) {
    try {
      const result = await this.verification.verify(organizationId, id, domain);
      await this.record(principal, meta, 'sso.domain_verified', id, { domain: result.domain });
      return result;
    } catch (error) {
      await this.record(principal, meta, 'sso.domain_verification_failed', id, {
        domain: domain.slice(0, 253),
      });
      throw error;
    }
  }

  private record(
    principal: AuthPrincipal,
    meta: RequestMeta,
    action: string,
    resourceId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.recordFor(principal, {
      action,
      resourceType: 'sso_connection',
      resourceId,
      metadata,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }
}
