import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { UpdateRetentionSettingsDto } from './dto/retention-settings.dto';
import { RetentionSettingsService, RetentionSettingsView } from './retention-settings.service';

@ApiTags('settings')
@ApiBearerAuth()
@Controller('v1/settings/retention')
@RequirePermissions(PERMISSIONS.ORG_SECURITY_MANAGE)
export class RetentionSettingsController {
  constructor(private readonly settings: RetentionSettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Read the data retention policy for this organization' })
  get(@CurrentOrganizationId() organizationId: string): Promise<RetentionSettingsView> {
    return this.settings.get(organizationId);
  }

  @Put()
  @ApiOperation({ summary: 'Override how long messages are kept (30 to 3650 days)' })
  update(
    @CurrentPrincipal() principal: AuthPrincipal,
    @CurrentOrganizationId() organizationId: string,
    @Body() dto: UpdateRetentionSettingsDto,
  ): Promise<RetentionSettingsView> {
    return this.settings.update(principal, organizationId, dto);
  }
}
