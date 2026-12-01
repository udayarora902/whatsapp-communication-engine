import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentOrganizationId } from '../../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { AgencyBillingService } from './agency-billing.service';
import { AgencyBillingQueryDto } from './agency.dto';

// Read only. Plan changes and payments stay with each client organization's own billing routes.
@ApiTags('agency')
@ApiBearerAuth()
@RequirePermissions(PERMISSIONS.AGENCY_MANAGE)
@Controller('v1/agency/billing')
export class AgencyBillingController {
  constructor(private readonly billing: AgencyBillingService) {}

  @Get()
  @ApiOperation({
    summary: 'Consolidated billing for client organizations: plan, usage, limits and invoices',
  })
  overview(@CurrentOrganizationId() agencyId: string, @Query() query: AgencyBillingQueryDto) {
    return this.billing.overview(agencyId, query);
  }
}
