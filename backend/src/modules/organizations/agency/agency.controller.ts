import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ClientInfo,
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { runWithoutTenant } from '../../../infra/tenancy/tenant-context';
import { AuditService } from '../../audit/audit.service';
import { RequestMeta } from '../../auth/login-protection.service';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { CreateClientOrganizationDto, DetachClientDto } from './agency.dto';
import { AgencyService } from './agency.service';

// Called in the agency's own organization context (x-organization-id is the agency).
@ApiTags('agency')
@ApiBearerAuth()
@RequirePermissions(PERMISSIONS.AGENCY_MANAGE)
@Controller('v1/agency/clients')
export class AgencyController {
  constructor(
    private readonly agency: AgencyService,
    private readonly audit: AuditService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Create a client organization managed by this agency' })
  async create(
    @CurrentOrganizationId() agencyId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateClientOrganizationDto,
    @ClientInfo() meta: RequestMeta,
  ) {
    const client = await this.agency.createClient(agencyId, dto);
    await this.record(principal, meta, 'agency.client_created', agencyId, client.id);
    await this.record(principal, meta, 'agency.client_created', client.id, client.id);
    return client;
  }

  @Get()
  @ApiOperation({ summary: 'Client organizations with members, channels, plan and usage' })
  list(@CurrentOrganizationId() agencyId: string, @Query() query: PaginationQueryDto) {
    return this.agency.listClients(agencyId, query);
  }

  @Post(':id/detach')
  @HttpCode(200)
  @ApiOperation({ summary: 'Stop managing a client; agency members lose implicit access' })
  async detach(
    @CurrentOrganizationId() agencyId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) clientId: string,
    @Body() dto: DetachClientDto,
    @ClientInfo() meta: RequestMeta,
  ) {
    const result = await this.agency.detach(agencyId, clientId, dto.newOwnerUserId);
    await this.record(principal, meta, 'agency.client_detached', agencyId, clientId);
    await this.record(principal, meta, 'agency.client_detached', clientId, clientId);
    return result;
  }

  private record(
    principal: AuthPrincipal,
    meta: RequestMeta,
    action: string,
    organizationId: string,
    clientId: string,
  ): Promise<void> {
    // Entries for the client organization are written outside the agency's tenant scope, which
    // row level security would otherwise refuse.
    return runWithoutTenant(async () =>
      this.audit.recordFor(principal, {
        organizationId,
        action,
        resourceType: 'organization',
        resourceId: clientId,
        metadata: { via: 'agency', agencyOrganizationId: principal.organizationId },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      }),
    );
  }
}
