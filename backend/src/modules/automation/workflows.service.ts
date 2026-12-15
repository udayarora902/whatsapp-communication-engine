import { Injectable } from '@nestjs/common';
import { Prisma, Workflow, WorkflowStatus } from '@prisma/client';
import {
  InvalidStateDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { EncryptionService } from '../../infra/crypto/encryption.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { Paginated } from '../../common/dto/pagination.dto';
import { BillingService } from '../billing/billing.service';
import { WorkflowDefinition } from './definition/workflow-definition.types';
import { validateWorkflowDefinition } from './definition/workflow-definition.validator';
import { CreateWorkflowDto, ListWorkflowsQueryDto, UpdateWorkflowDto } from './dto/workflow.dto';
import { generateWebhookSecret } from './triggers/webhook-signature';
import { WorkflowCacheService } from './workflow-cache.service';
import { lastRunByWorkflow } from './workflow-last-run';

export const WEBHOOK_SECRET_FIELD = 'secretEncrypted';

type WorkflowWithVersions = Prisma.WorkflowGetPayload<{
  include: { activeVersion: true; versions: { take: 1; orderBy: { version: 'desc' } } };
}>;

// Throws a readable validation error when the graph is invalid and returns the typed definition.
export function assertValidDefinition(input: unknown): WorkflowDefinition {
  const result = validateWorkflowDefinition(input);
  if (!result.valid) {
    throw new ValidationDomainError('Workflow definition is invalid', {
      errors: result.errors,
      warnings: result.warnings,
    });
  }
  return input as WorkflowDefinition;
}

export function entryTriggerType(definition: WorkflowDefinition): string | undefined {
  const entry = definition.nodes.find((node) => node.id === definition.entryNodeId);
  return entry ? (entry.config.type as string | undefined) : undefined;
}

@Injectable()
export class WorkflowsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly cache: WorkflowCacheService,
    private readonly billing: BillingService,
  ) {}

  // Creating counts every workflow that is not archived or deleted, so drafts cannot pile up past
  // the plan. Activating (publish, resume) counts only ACTIVE workflows other than this one.
  async assertWorkflowCapacity(
    organizationId: string,
    mode: 'create' | 'activate',
    workflowId?: string,
  ): Promise<void> {
    const where: Prisma.WorkflowWhereInput =
      mode === 'create'
        ? { organizationId, deletedAt: null, status: { not: WorkflowStatus.ARCHIVED } }
        : {
            organizationId,
            deletedAt: null,
            status: WorkflowStatus.ACTIVE,
            ...(workflowId ? { NOT: { id: workflowId } } : {}),
          };
    const count = await this.prisma.workflow.count({ where });
    await this.billing.assertEntityLimit(organizationId, 'workflows', count);
  }

  async create(
    organizationId: string,
    createdById: string | undefined,
    dto: CreateWorkflowDto,
  ): Promise<{ workflow: WorkflowWithVersions; webhookSecret?: string }> {
    const definition = assertValidDefinition(dto.definition);
    this.assertTriggerMatches(definition, dto.triggerType);
    await this.assertWorkflowCapacity(organizationId, 'create');
    const triggerConfig: Record<string, unknown> = { ...(dto.triggerConfig ?? {}) };
    let webhookSecret: string | undefined;
    if (dto.triggerType === 'webhook') {
      webhookSecret = generateWebhookSecret();
      triggerConfig[WEBHOOK_SECRET_FIELD] = this.encryption.encrypt(webhookSecret).ciphertext;
    }
    const workflow = await this.prisma.runInTransaction(async (tx) => {
      const created = await tx.workflow.create({
        data: {
          organizationId,
          name: dto.name,
          description: dto.description,
          triggerType: dto.triggerType,
          triggerConfig: triggerConfig as Prisma.InputJsonValue,
          settings: (dto.settings ?? {}) as Prisma.InputJsonValue,
          createdById,
        },
      });
      await tx.workflowVersion.create({
        data: {
          workflowId: created.id,
          version: 1,
          definition: definition as unknown as Prisma.InputJsonValue,
          createdById,
        },
      });
      return created;
    });
    return { workflow: await this.get(organizationId, workflow.id), webhookSecret };
  }

  async get(organizationId: string, workflowId: string): Promise<WorkflowWithVersions> {
    const workflow = await this.prisma.workflow.findFirst({
      where: { id: workflowId, organizationId, deletedAt: null },
      include: { activeVersion: true, versions: { take: 1, orderBy: { version: 'desc' } } },
    });
    if (!workflow) {
      throw new NotFoundDomainError('Workflow', workflowId);
    }
    return workflow;
  }

  async list(
    organizationId: string,
    query: ListWorkflowsQueryDto,
  ): Promise<Paginated<Workflow & { lastRunAt: Date | null }>> {
    const where: Prisma.WorkflowWhereInput = {
      organizationId,
      deletedAt: null,
      status: query.status as WorkflowStatus | undefined,
      triggerType: query.triggerType,
    };
    const [items, total] = await Promise.all([
      this.prisma.workflow.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.workflow.count({ where }),
    ]);
    const lastRun = await lastRunByWorkflow(
      this.prisma,
      items.map((w) => w.id),
    );
    return {
      items: items.map((w) => ({ ...w, lastRunAt: lastRun.get(w.id) ?? null })),
      page: query.page,
      pageSize: query.pageSize,
      total,
      hasMore: query.page * query.pageSize < total,
    };
  }

  async update(
    organizationId: string,
    workflowId: string,
    dto: UpdateWorkflowDto,
  ): Promise<WorkflowWithVersions> {
    const existing = await this.get(organizationId, workflowId);
    const settings = dto.settings
      ? { ...(existing.settings as object), ...dto.settings }
      : undefined;
    await this.prisma.workflow.update({
      where: { id: existing.id },
      data: {
        name: dto.name,
        description: dto.description,
        settings: settings as Prisma.InputJsonValue | undefined,
      },
    });
    await this.cache.invalidate(organizationId);
    return this.get(organizationId, workflowId);
  }

  async pause(organizationId: string, workflowId: string): Promise<WorkflowWithVersions> {
    return this.transition(
      organizationId,
      workflowId,
      [WorkflowStatus.ACTIVE],
      WorkflowStatus.PAUSED,
    );
  }

  async resume(organizationId: string, workflowId: string): Promise<WorkflowWithVersions> {
    const workflow = await this.get(organizationId, workflowId);
    if (!workflow.activeVersionId) {
      throw new InvalidStateDomainError('Workflow has no published version to resume');
    }
    if (workflow.status === WorkflowStatus.PAUSED) {
      await this.assertWorkflowCapacity(organizationId, 'activate', workflow.id);
    }
    return this.transition(
      organizationId,
      workflowId,
      [WorkflowStatus.PAUSED],
      WorkflowStatus.ACTIVE,
    );
  }

  async archive(organizationId: string, workflowId: string): Promise<WorkflowWithVersions> {
    return this.transition(
      organizationId,
      workflowId,
      [WorkflowStatus.DRAFT, WorkflowStatus.ACTIVE, WorkflowStatus.PAUSED],
      WorkflowStatus.ARCHIVED,
    );
  }

  async duplicate(
    organizationId: string,
    workflowId: string,
    createdById?: string,
  ): Promise<WorkflowWithVersions> {
    const source = await this.get(organizationId, workflowId);
    const latest = source.activeVersion ?? source.versions[0];
    if (!latest) {
      throw new InvalidStateDomainError('Workflow has no version to duplicate');
    }
    await this.assertWorkflowCapacity(organizationId, 'create');
    const triggerConfig = { ...(source.triggerConfig as Record<string, unknown>) };
    if (source.triggerType === 'webhook') {
      // A copy must not share the original webhook secret.
      triggerConfig[WEBHOOK_SECRET_FIELD] =
        this.encryption.encrypt(generateWebhookSecret()).ciphertext;
    }
    const copy = await this.prisma.runInTransaction(async (tx) => {
      const created = await tx.workflow.create({
        data: {
          organizationId,
          name: `${source.name} (copy)`.slice(0, 120),
          description: source.description,
          triggerType: source.triggerType,
          triggerConfig: triggerConfig as Prisma.InputJsonValue,
          settings: source.settings as Prisma.InputJsonValue,
          createdById,
        },
      });
      await tx.workflowVersion.create({
        data: {
          workflowId: created.id,
          version: 1,
          definition: latest.definition as Prisma.InputJsonValue,
          createdById,
        },
      });
      return created;
    });
    return this.get(organizationId, copy.id);
  }

  async rotateWebhookSecret(
    organizationId: string,
    workflowId: string,
  ): Promise<{ webhookSecret: string }> {
    const workflow = await this.get(organizationId, workflowId);
    if (workflow.triggerType !== 'webhook') {
      throw new InvalidStateDomainError('Only webhook workflows have a secret');
    }
    const webhookSecret = generateWebhookSecret();
    const triggerConfig = {
      ...(workflow.triggerConfig as Record<string, unknown>),
      [WEBHOOK_SECRET_FIELD]: this.encryption.encrypt(webhookSecret).ciphertext,
    };
    await this.prisma.workflow.update({
      where: { id: workflow.id },
      data: { triggerConfig: triggerConfig as Prisma.InputJsonValue },
    });
    return { webhookSecret };
  }

  assertTriggerMatches(definition: WorkflowDefinition, triggerType: string): void {
    const entryType = entryTriggerType(definition);
    if (entryType !== triggerType) {
      throw new ValidationDomainError(
        `The entry trigger node type (${entryType ?? 'missing'}) must match the workflow triggerType (${triggerType})`,
      );
    }
  }

  private async transition(
    organizationId: string,
    workflowId: string,
    from: WorkflowStatus[],
    to: WorkflowStatus,
  ): Promise<WorkflowWithVersions> {
    const workflow = await this.get(organizationId, workflowId);
    if (!from.includes(workflow.status)) {
      throw new InvalidStateDomainError(`Cannot move workflow from ${workflow.status} to ${to}`);
    }
    await this.prisma.workflow.update({ where: { id: workflow.id }, data: { status: to } });
    await this.cache.invalidate(organizationId);
    return this.get(organizationId, workflowId);
  }
}
