import { Injectable } from '@nestjs/common';
import { WorkflowStatus } from '@prisma/client';
import { CacheService } from '../../infra/redis/cache.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { WorkflowSettings } from './definition/workflow-definition.types';

export interface ActiveWorkflowSummary {
  id: string;
  versionId: string;
  entryNodeId: string;
  triggerConfig: Record<string, unknown>;
  settings: WorkflowSettings;
}

const TTL_SECONDS = 30;

// Trigger dispatch runs on every domain event, so the list of active workflows per organization
// and trigger type is cached briefly and dropped whenever a workflow changes state.
@Injectable()
export class WorkflowCacheService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  getActive(organizationId: string, triggerType: string): Promise<ActiveWorkflowSummary[]> {
    return this.cache.remember(this.key(organizationId, triggerType), TTL_SECONDS, () =>
      this.load(organizationId, triggerType),
    );
  }

  async invalidate(organizationId: string): Promise<void> {
    await this.cache.forgetPrefix(`automation:active:${organizationId}:`);
  }

  private async load(
    organizationId: string,
    triggerType: string,
  ): Promise<ActiveWorkflowSummary[]> {
    const workflows = await this.prisma.workflow.findMany({
      where: {
        organizationId,
        triggerType,
        status: WorkflowStatus.ACTIVE,
        deletedAt: null,
        activeVersionId: { not: null },
      },
      select: {
        id: true,
        triggerConfig: true,
        settings: true,
        activeVersion: { select: { id: true, definition: true } },
      },
      take: 500,
    });
    const summaries: ActiveWorkflowSummary[] = [];
    for (const workflow of workflows) {
      if (!workflow.activeVersion) continue;
      const definition = workflow.activeVersion.definition as { entryNodeId?: string };
      if (typeof definition.entryNodeId !== 'string') continue;
      summaries.push({
        id: workflow.id,
        versionId: workflow.activeVersion.id,
        entryNodeId: definition.entryNodeId,
        triggerConfig: (workflow.triggerConfig ?? {}) as Record<string, unknown>,
        settings: (workflow.settings ?? {}) as WorkflowSettings,
      });
    }
    return summaries;
  }

  private key(organizationId: string, triggerType: string): string {
    return `automation:active:${organizationId}:${triggerType}`;
  }
}
