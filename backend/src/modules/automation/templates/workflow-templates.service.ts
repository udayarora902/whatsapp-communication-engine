import { Injectable } from '@nestjs/common';
import { NotFoundDomainError } from '../../../common/errors/domain.errors';
import { InstallWorkflowTemplateDto } from '../dto/workflow-template.dto';
import { WorkflowsService } from '../workflows.service';
import { findWorkflowTemplate, WORKFLOW_TEMPLATES } from './template-catalog';
import { resolveTemplateInputs } from './template-inputs';
import { WorkflowTemplate } from './template.types';

export interface WorkflowTemplateSummary {
  key: string;
  name: string;
  description: string;
  category: string;
  triggerType: string;
  messageTemplates: WorkflowTemplate['messageTemplates'];
  inputs: WorkflowTemplate['inputs'];
}

@Injectable()
export class WorkflowTemplatesService {
  constructor(private readonly workflows: WorkflowsService) {}

  list(): { items: WorkflowTemplateSummary[] } {
    return {
      items: WORKFLOW_TEMPLATES.map((template) => ({
        key: template.key,
        name: template.name,
        description: template.description,
        category: template.category,
        triggerType: template.triggerType,
        messageTemplates: template.messageTemplates,
        inputs: template.inputs,
      })),
    };
  }

  // Installs as a DRAFT with version 1. Creation goes through WorkflowsService so the definition
  // is validated and plan limits apply exactly as for a hand built workflow; activation stays an
  // explicit publish.
  async install(
    organizationId: string,
    userId: string | undefined,
    key: string,
    dto: InstallWorkflowTemplateDto,
  ) {
    const template = findWorkflowTemplate(key);
    if (!template) {
      throw new NotFoundDomainError('Workflow template', key);
    }
    const inputs = resolveTemplateInputs(template.inputs, dto.inputs ?? {});
    const blueprint = template.build(inputs);
    const { workflow } = await this.workflows.create(organizationId, userId, {
      name: dto.name ?? blueprint.name,
      description: blueprint.description,
      triggerType: blueprint.triggerType,
      triggerConfig: { ...blueprint.triggerConfig, templateKey: template.key },
      definition: blueprint.definition as unknown as Record<string, unknown>,
      settings: blueprint.settings,
    });
    return workflow;
  }
}
