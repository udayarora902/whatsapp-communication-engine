import { Injectable } from '@nestjs/common';
import { Prisma, WorkflowStatus, WorkflowVersion } from '@prisma/client';
import { InvalidStateDomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DefinitionValidationResult } from './definition/workflow-definition.types';
import { validateWorkflowDefinition } from './definition/workflow-definition.validator';
import { WorkflowCacheService } from './workflow-cache.service';
import { WorkflowsService, assertValidDefinition } from './workflows.service';

@Injectable()
export class WorkflowVersionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly workflows: WorkflowsService,
    private readonly cache: WorkflowCacheService,
  ) {}

  validate(definition: unknown): DefinitionValidationResult {
    return validateWorkflowDefinition(definition);
  }

  async list(organizationId: string, workflowId: string): Promise<WorkflowVersion[]> {
    await this.workflows.get(organizationId, workflowId);
    return this.prisma.workflowVersion.findMany({
      where: { workflowId },
      orderBy: { version: 'desc' },
      take: 100,
    });
  }

  // Saves a new unpublished version. Drafts never affect running executions, which keep pointing
  // at the version they started with.
  async saveDraft(
    organizationId: string,
    workflowId: string,
    definitionInput: unknown,
    createdById?: string,
  ): Promise<WorkflowVersion> {
    const workflow = await this.workflows.get(organizationId, workflowId);
    if (workflow.status === WorkflowStatus.ARCHIVED) {
      throw new InvalidStateDomainError('Archived workflows cannot be edited');
    }
    const definition = assertValidDefinition(definitionInput);
    this.workflows.assertTriggerMatches(definition, workflow.triggerType);
    return this.prisma.runInTransaction(async (tx) => {
      const latest = await tx.workflowVersion.findFirst({
        where: { workflowId },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      return tx.workflowVersion.create({
        data: {
          workflowId,
          version: (latest?.version ?? 0) + 1,
          definition: definition as unknown as Prisma.InputJsonValue,
          createdById,
        },
      });
    });
  }

  async publish(
    organizationId: string,
    workflowId: string,
    versionId: string,
  ): Promise<WorkflowVersion> {
    const workflow = await this.workflows.get(organizationId, workflowId);
    if (workflow.status === WorkflowStatus.ARCHIVED) {
      throw new InvalidStateDomainError('Archived workflows cannot be published');
    }
    const version = await this.prisma.workflowVersion.findFirst({
      where: { id: versionId, workflowId },
    });
    if (!version) {
      throw new NotFoundDomainError('Workflow version', versionId);
    }
    // Validation rules may have tightened since the draft was saved, so re-validate on publish.
    const definition = assertValidDefinition(version.definition);
    this.workflows.assertTriggerMatches(definition, workflow.triggerType);
    if (workflow.status !== WorkflowStatus.ACTIVE) {
      await this.workflows.assertWorkflowCapacity(organizationId, 'activate', workflow.id);
    }
    const published = await this.prisma.runInTransaction(async (tx) => {
      const updated = await tx.workflowVersion.update({
        where: { id: version.id },
        data: { publishedAt: version.publishedAt ?? new Date() },
      });
      await tx.workflow.update({
        where: { id: workflow.id },
        data: { activeVersionId: version.id, status: WorkflowStatus.ACTIVE },
      });
      return updated;
    });
    await this.cache.invalidate(organizationId);
    return published;
  }
}
