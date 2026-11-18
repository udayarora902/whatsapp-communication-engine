import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentOrganizationId,
  CurrentPrincipal,
} from '../../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../../common/decorators/permissions.decorator';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { AuditService } from '../../audit/audit.service';
import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { InstallWorkflowTemplateDto } from '../dto/workflow-template.dto';
import { WorkflowTemplatesService } from './workflow-templates.service';

// Registered before WorkflowsController so /automations/templates is not captured by /:id.
@ApiTags('automations')
@ApiBearerAuth()
@Controller('v1/automations/templates')
export class WorkflowTemplatesController {
  constructor(
    private readonly templates: WorkflowTemplatesService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @AllowApiKey()
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_READ)
  list() {
    return this.templates.list();
  }

  @Post(':key/install')
  @RequirePermissions(PERMISSIONS.AUTOMATIONS_WRITE)
  async install(
    @CurrentOrganizationId() organizationId: string,
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('key') key: string,
    @Body() dto: InstallWorkflowTemplateDto,
  ) {
    const workflow = await this.templates.install(organizationId, principal.userId, key, dto);
    await this.audit.recordFor(principal, {
      action: 'workflow.template_installed',
      resourceType: 'workflow',
      resourceId: workflow.id,
      metadata: { templateKey: key },
    });
    return workflow;
  }
}
