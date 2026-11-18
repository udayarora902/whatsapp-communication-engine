import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { CampaignAbReportService } from './ab/campaign-ab-report.service';
import { CampaignAbService } from './ab/campaign-ab.service';
import { CampaignRetargetService } from './campaign-retarget.service';
import { SelectWinnerDto } from './dto/ab-test.dto';
import { RetargetCampaignDto, RetargetPreviewQueryDto } from './dto/retarget.dto';

// A/B testing and retargeting endpoints, kept apart from the lifecycle controller.
@ApiTags('campaigns')
@ApiBearerAuth()
@ApiSecurity('api-key')
@Controller('v1/campaigns')
export class CampaignGrowthController {
  constructor(
    private readonly ab: CampaignAbService,
    private readonly abReport: CampaignAbReportService,
    private readonly retarget: CampaignRetargetService,
  ) {}

  @Get(':id/ab')
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_READ)
  getAbReport(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.abReport.report(organizationId, id);
  }

  @Post(':id/ab/winner')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_EXECUTE)
  selectWinner(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SelectWinnerDto,
  ) {
    return this.ab.selectManually(organizationId, principal, id, dto.variantKey);
  }

  @Post(':id/retarget')
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_WRITE)
  createRetarget(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RetargetCampaignDto,
  ) {
    return this.retarget.create(organizationId, principal, id, dto);
  }

  @Get(':id/retarget/preview')
  @RequirePermissions(PERMISSIONS.CAMPAIGNS_READ)
  previewRetarget(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: RetargetPreviewQueryDto,
  ) {
    return this.retarget.preview(organizationId, id, query.audience);
  }
}
