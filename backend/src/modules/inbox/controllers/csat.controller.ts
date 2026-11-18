import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentOrganizationId } from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { CsatReportsService } from '../csat-reports.service';
import { CsatRangeQueryDto, ListCsatQueryDto } from '../dto/csat.dto';

@ApiTags('inbox')
@ApiBearerAuth()
@Controller('v1/inbox/csat')
export class CsatController {
  constructor(private readonly reports: CsatReportsService) {}

  // Individual answers carry customer comments about named agents, so listing them is limited to
  // inbox managers; the aggregate summary is available to every inbox reader like other metrics.
  @Get()
  @RequirePermissions(PERMISSIONS.INBOX_MANAGE)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: ListCsatQueryDto) {
    return this.reports.list(organizationId, query);
  }

  @Get('summary')
  @RequirePermissions(PERMISSIONS.INBOX_READ)
  summary(@CurrentOrganizationId() organizationId: string, @Query() query: CsatRangeQueryDto) {
    return this.reports.summary(organizationId, this.reports.resolveRange(query));
  }
}
