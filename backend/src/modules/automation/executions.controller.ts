import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentOrganizationId } from '../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { ListExecutionsQueryDto } from './dto/execution.dto';
import { ExecutionsService } from './executions.service';

@ApiTags('automations')
@ApiBearerAuth()
@Controller('v1/automations/executions')
export class ExecutionsController {
  constructor(private readonly executions: ExecutionsService) {}

  @Get()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: ListExecutionsQueryDto) {
    return this.executions.list(organizationId, query);
  }

  @Get(':executionId')
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_READ)
  get(
    @CurrentOrganizationId() organizationId: string,
    @Param('executionId', ParseUUIDPipe) executionId: string,
  ) {
    return this.executions.get(organizationId, executionId);
  }

  @Post(':executionId/cancel')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  cancel(
    @CurrentOrganizationId() organizationId: string,
    @Param('executionId', ParseUUIDPipe) executionId: string,
  ) {
    return this.executions.cancel(organizationId, executionId);
  }

  @Post(':executionId/retry')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  retry(
    @CurrentOrganizationId() organizationId: string,
    @Param('executionId', ParseUUIDPipe) executionId: string,
  ) {
    return this.executions.retry(organizationId, executionId);
  }
}
