import {
  Body,
  Controller,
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
import { AllowApiKey, RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { ManualTriggerDto } from './dto/trigger.dto';
import {
  CreateWorkflowDto,
  ListWorkflowsQueryDto,
  SaveVersionDto,
  UpdateWorkflowDto,
  ValidateDefinitionDto,
} from './dto/workflow.dto';
import { ExecutionsService } from './executions.service';
import { WorkflowVersionsService } from './workflow-versions.service';
import { WorkflowsService } from './workflows.service';

@ApiTags('automations')
@ApiBearerAuth()
@Controller('v1/automations')
export class WorkflowsController {
  constructor(
    private readonly workflows: WorkflowsService,
    private readonly versions: WorkflowVersionsService,
    private readonly executions: ExecutionsService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_READ)
  list(@CurrentOrganizationId() organizationId: string, @Query() query: ListWorkflowsQueryDto) {
    return this.workflows.list(organizationId, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  create(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Body() dto: CreateWorkflowDto,
  ) {
    return this.workflows.create(organizationId, principal.userId, dto);
  }

  @Post('validate')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_READ)
  validate(@Body() dto: ValidateDefinitionDto) {
    return this.versions.validate(dto.definition);
  }

  @Get(':id')
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_READ)
  get(@CurrentOrganizationId() organizationId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.workflows.get(organizationId, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  update(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWorkflowDto,
  ) {
    return this.workflows.update(organizationId, id, dto);
  }

  @Get(':id/versions')
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_READ)
  listVersions(
    @CurrentOrganizationId() organizationId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.versions.list(organizationId, id);
  }

  @Post(':id/versions')
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  saveVersion(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveVersionDto,
  ) {
    return this.versions.saveDraft(organizationId, id, dto.definition, principal.userId);
  }

  @Post(':id/versions/:versionId/publish')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  async publish(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
  ) {
    const version = await this.versions.publish(organizationId, id, versionId);
    await this.record(principal, 'workflow.published', id, { versionId, version: version.version });
    return this.workflows.get(organizationId, id);
  }

  @Post(':id/pause')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  async pause(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const workflow = await this.workflows.pause(organizationId, id);
    await this.record(principal, 'workflow.paused', id);
    return workflow;
  }

  @Post(':id/resume')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  async resume(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const workflow = await this.workflows.resume(organizationId, id);
    await this.record(principal, 'workflow.resumed', id);
    return workflow;
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  async archive(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const workflow = await this.workflows.archive(organizationId, id);
    await this.record(principal, 'workflow.archived', id);
    return workflow;
  }

  @Post(':id/duplicate')
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  duplicate(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.workflows.duplicate(organizationId, id, principal.userId);
  }

  @Post(':id/webhook-secret/rotate')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  async rotateSecret(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.workflows.rotateWebhookSecret(organizationId, id);
    await this.record(principal, 'workflow.webhook_secret_rotated', id);
    return result;
  }

  @Post(':id/trigger')
  @HttpCode(202)
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  trigger(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ManualTriggerDto,
  ) {
    return this.executions.triggerManually(organizationId, id, dto, {
      userId: principal.userId,
      apiKeyId: principal.apiKeyId,
    });
  }

  private record(
    principal: AuthPrincipal,
    action: string,
    workflowId: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.recordFor(principal, {
      action,
      resourceType: 'workflow',
      resourceId: workflowId,
      metadata,
    });
  }
}
