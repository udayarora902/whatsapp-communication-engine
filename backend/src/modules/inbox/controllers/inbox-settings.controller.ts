import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { isWithinBusinessHours, nextOpening } from '../business-hours';
import { UpdateInboxSettingsDto } from '../dto/inbox-settings.dto';
import { InboxMetricsService } from '../inbox-metrics.service';
import { InboxSettingsService } from '../inbox-settings.service';

@ApiTags('inbox')
@ApiBearerAuth()
@Controller('v1/inbox')
export class InboxSettingsController {
  constructor(
    private readonly settings: InboxSettingsService,
    private readonly metrics: InboxMetricsService,
  ) {}

  @Get('settings')
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  getSettings(@CurrentOrganizationId() organizationId: string) {
    return this.settings.get(organizationId);
  }

  @Put('settings')
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  updateSettings(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: UpdateInboxSettingsDto,
  ) {
    return this.settings.update(organizationId, dto, principal);
  }

  @Get('metrics')
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  getMetrics(@CurrentOrganizationId() organizationId: string) {
    return this.metrics.snapshot(organizationId);
  }

  @Get('business-hours/status')
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  async businessHoursStatus(@CurrentOrganizationId() organizationId: string) {
    const { businessHours } = await this.settings.get(organizationId);
    const now = new Date();
    const open = isWithinBusinessHours(businessHours, now);
    return {
      configured: businessHours !== null,
      timezone: businessHours?.timezone ?? null,
      open,
      nextOpeningAt: open ? null : (nextOpening(businessHours, now)?.toISOString() ?? null),
    };
  }
}
