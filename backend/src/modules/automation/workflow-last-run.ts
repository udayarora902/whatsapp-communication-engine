import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';

// Latest run start per workflow, for a page of workflows. One index probe per id on
// (workflowId, startedAt) rather than aggregating every run, so busy workflows stay cheap.
// Callers pass ids already scoped to the organization.
export async function lastRunByWorkflow(
  prisma: PrismaService,
  workflowIds: string[],
): Promise<Map<string, Date>> {
  if (workflowIds.length === 0) {
    return new Map();
  }
  const rows = await prisma.$queryRaw<Array<{ workflowId: string; startedAt: Date }>>`
    SELECT w.id AS "workflowId", e."startedAt"
    FROM unnest(ARRAY[${Prisma.join(workflowIds.map((id) => Prisma.sql`${id}::uuid`))}]) AS w(id)
    CROSS JOIN LATERAL (
      SELECT "startedAt" FROM "workflow_executions"
      WHERE "workflowId" = w.id ORDER BY "startedAt" DESC LIMIT 1
    ) e`;
  return new Map(rows.map((r) => [r.workflowId, r.startedAt]));
}
