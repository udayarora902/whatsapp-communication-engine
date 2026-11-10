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
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { ApiKeysService } from './api-keys.service';
import { CreateApiKeyDto, UpdateApiKeyDto } from './dto/api-keys.dto';

@ApiTags('api-keys')
@ApiBearerAuth()
@Controller('v1/api-keys')
@RequirePermissions(PERMISSIONS.API_KEYS_MANAGE)
export class ApiKeysController {
  constructor(
    private readonly apiKeys: ApiKeysService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list(@CurrentOrganizationId() organizationId: string) {
    return this.apiKeys.list(organizationId);
  }

  @Post()
  async create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateApiKeyDto,
  ) {
    const result = await this.apiKeys.create(organizationId, principal.userId, dto);
    await this.audit.recordFor(principal, {
      action: 'api_key.created',
      resourceType: 'api_key',
      resourceId: result.apiKey.id,
      metadata: { scopes: dto.scopes, allowedIps: result.apiKey.allowedIps },
    });
    return result;
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update name, scopes, rate limit or IP allowlist of an active key' })
  async update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateApiKeyDto,
  ) {
    const apiKey = await this.apiKeys.update(organizationId, id, dto);
    await this.audit.recordFor(principal, {
      action: 'api_key.updated',
      resourceType: 'api_key',
      resourceId: id,
      metadata: { fields: Object.keys(dto), ...dto },
    });
    return apiKey;
  }

  @Post(':id/rotate')
  @ApiOperation({ summary: 'Issue a new secret with the same settings and revoke the old key' })
  async rotate(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.apiKeys.rotate(organizationId, id, principal.userId);
    await this.audit.recordFor(principal, {
      action: 'api_key.rotated',
      resourceType: 'api_key',
      resourceId: result.apiKey.id,
      metadata: { replacedApiKeyId: id },
    });
    return result;
  }

  @Delete(':id')
  @HttpCode(204)
  async revoke(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.apiKeys.revoke(organizationId, id);
    await this.audit.recordFor(principal, {
      action: 'api_key.revoked',
      resourceType: 'api_key',
      resourceId: id,
    });
  }
}
