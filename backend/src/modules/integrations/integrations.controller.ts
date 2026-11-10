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
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../common/decorators/current-principal.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import {
  CreateIntegrationDto,
  IntegrationEventsQueryDto,
  UpdateIntegrationDto,
} from './dto/integrations.dto';
import { IntegrationEventsService } from './integration-events.service';
import { IntegrationsService } from './integrations.service';

@ApiTags('integrations')
@ApiBearerAuth()
@Controller('v1/integrations')
export class IntegrationsController {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly events: IntegrationEventsService,
  ) {}

  @Get('providers')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  providers() {
    return this.integrations.providers();
  }

  @Get()
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  list(@CurrentOrganizationId() organizationId: string) {
    return this.integrations.list(organizationId);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_MANAGE)
  create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateIntegrationDto,
  ) {
    return this.integrations.create(organizationId, principal, dto);
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.get(organizationId, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_MANAGE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateIntegrationDto,
  ) {
    return this.integrations.update(organizationId, principal, id, dto);
  }

  @Post(':id/test')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_MANAGE)
  test(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.integrations.testConnection(organizationId, id);
  }

  @Post(':id/disconnect')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_MANAGE)
  disconnect(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.integrations.disconnect(organizationId, principal, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_MANAGE)
  async remove(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.integrations.remove(organizationId, principal, id);
  }

  @Get(':id/events')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  listEvents(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: IntegrationEventsQueryDto,
  ) {
    return this.events.list(organizationId, id, query);
  }

  @Post(':id/events/:eventId/retry')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_MANAGE)
  retryEvent(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ) {
    return this.events.retry(organizationId, id, eventId);
  }
}
