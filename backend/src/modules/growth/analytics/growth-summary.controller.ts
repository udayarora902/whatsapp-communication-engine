import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentOrganizationId } from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { GrowthSummaryQueryDto } from '../dto/summary.dto';
import { GrowthSummaryService } from './growth-summary.service';

@ApiTags('growth')
@ApiBearerAuth()
@Controller('v1/growth/summary')
export class GrowthSummaryController {
  constructor(private readonly summary: GrowthSummaryService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.GROWTH_READ)
  get(@CurrentOrganizationId() organizationId: string, @Query() query: GrowthSummaryQueryDto) {
    return this.summary.summary(organizationId, query);
  }
}
